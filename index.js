export default {
  async fetch(request, env) {
    if (request.method !== "POST") {
      return new Response("Weather Ultra Worker is running", { status: 200 });
    }

    const secret = request.headers.get("X-Telegram-Bot-Api-Secret-Token");
    if (env.WEBHOOK_SECRET && secret !== env.WEBHOOK_SECRET) {
      return new Response("Unauthorized", { status: 401 });
    }

    if (!env.BOT_TOKEN) {
      return new Response("Missing BOT_TOKEN", { status: 500 });
    }

    let update;
    try {
      update = await request.json();
    } catch {
      return new Response("Bad JSON", { status: 400 });
    }

    const msg = update.message;
    if (!msg?.chat?.id || !msg?.text) {
      return new Response("OK", { status: 200 });
    }

    const chatId = msg.chat.id;
    const text = msg.text.trim();

    if (text === "/start" || text === "/help") {
      const welcome = [
        "⚡ *Hava Proqnozu — ULTRA*",
        "",
        "Sadəcə şəhər, rayon, qəsəbə və ya kənd adı yazın:",
        "• Məsələn: *İmişli*, *Bakı*, *Şəki*, *Lənkəran*, *Xınalıq*, *Gədəbəy*",
        "• Daha dəqiq nəticə üçün rayon adını da əlavə edə bilərsiniz (məsələn: *Qaradonlu İmişli*)",
        "",
        "Daxildir: Cari hava, hiss olunan temp., çiy nöqtəsi, külək/şiddət, təzyiq, görünüş, AQI/PM2.5/PM10, UV, günəş/ay məlumatı, yaxın saatlar, 7 günlük proqnoz və ağıllı xəbərdarlıqlar.",
      ].join("\n");

      await sendSmartMessage(env.BOT_TOKEN, chatId, welcome);
      return new Response("OK", { status: 200 });
    }

    const query = text.replace(/^\/hava\s*/i, "").trim();
    if (!query) {
      await sendSmartMessage(
        env.BOT_TOKEN,
        chatId,
        "Zəhmət olmasa şəhər, rayon və ya kənd adı yazın."
      );
      return new Response("OK", { status: 200 });
    }

    try {
      const matches = await searchPlacesSmart(query);
      if (!matches.length) {
        await sendSmartMessage(
          env.BOT_TOKEN,
          chatId,
          `"${query}" üzrə məkan tapılmadı. Adı yoxlayıb yenidən yazın.`
        );
        return new Response("OK", { status: 200 });
      }

      const primary = matches[0];
      const title = formatPlaceTitle(primary);
      const ultraReport = await buildUltraReport(
        primary.latitude,
        primary.longitude,
        title,
        matches.slice(1)
      );

      await sendSmartMessage(env.BOT_TOKEN, chatId, ultraReport);
    } catch (err) {
      const errDetail = String(err?.message || "Naməlum xəta");
      await sendSmartMessage(
        env.BOT_TOKEN,
        chatId,
        `Məlumat alınarkən xəta baş verdi (${errDetail}). Bir az sonra yenidən cəhd edin.`
      );
    }

    return new Response("OK", { status: 200 });
  },
};

function formatPlaceTitle(place) {
  return [place.name, place.admin1, place.country]
    .filter(Boolean)
    .filter((v, i, arr) => arr.indexOf(v) === i)
    .join(", ");
}

async function searchPlacesSmart(query) {
  const queries = [query];
  if (!/azərbaycan|azerbaijan/i.test(query)) {
    queries.push(`${query} Azerbaijan`);
  }

  const collected = [];
  const seen = new Set();

  for (const q of queries) {
    const url =
      `https://geocoding-api.open-meteo.com/v1/search` +
      `?name=${encodeURIComponent(q)}&count=8&language=az&format=json`;

    const res = await fetch(url);
    if (!res.ok) continue;

    const data = await res.json();
    if (!Array.isArray(data?.results)) continue;

    for (const item of data.results) {
      const key = `${item.name}|${item.admin1 || ""}|${item.country_code || ""}|${Number(item.latitude).toFixed(2)}|${Number(item.longitude).toFixed(2)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      collected.push(item);
    }

    if (collected.some((x) => x.country_code === "AZ")) {
      break;
    }
  }

  collected.sort((a, b) => {
    const aAz = a.country_code === "AZ" ? 1 : 0;
    const bAz = b.country_code === "AZ" ? 1 : 0;
    if (aAz !== bAz) return bAz - aAz;
    return (b.population || 0) - (a.population || 0);
  });

  return collected;
}

function describeWeather(code) {
  if (code === 0) return "☀️ Açıq səma";
  if (code === 1) return "🌤 Əsasən aydın";
  if (code === 2) return "⛅ Qismən buludlu";
  if (code === 3) return "☁️ Tutqun / buludlu";
  if (code === 45) return "🌫 Duman";
  if (code === 48) return "🌫 Buzlu duman / çən";
  if (code === 51) return "🌦 Yüngül çiskin";
  if (code === 53) return "🌦 Mülayim çiskin";
  if (code === 55) return "🌧 Sıx çiskin";
  if (code === 56 || code === 57) return "🌧 Donan çiskin";
  if (code === 61) return "🌦 Yüngül yağış";
  if (code === 63) return "🌧 Mülayim yağış";
  if (code === 65) return "🌧 Güclü yağış";
  if (code === 66 || code === 67) return "🌨 Donan yağış";
  if (code === 71) return "❄️ Yüngül qar";
  if (code === 73) return "❄️ Mülayim qar";
  if (code === 75) return "❄️ Güclü qar";
  if (code === 77) return "🌨 Qar dənələri";
  if (code === 80) return "🌦 Qısamüddətli leysan";
  if (code === 81 || code === 82) return "⛈ Güclü leysan yağış";
  if (code === 85 || code === 86) return "🌨 Qar leysanı";
  if (code === 95) return "⛈ İldırım və göy gurultusu";
  if (code === 96 || code === 99) return "⛈ Dolu / güclü tufan";
  return "🌡 Dəyişkən hava";
}

function windDirection(deg) {
  if (deg === undefined || deg === null || Number.isNaN(Number(deg))) return "";
  const dirs = [
    "Şimal", "Şimal-Şimal-Şərq", "Şimal-Şərq", "Şərq-Şimal-Şərq",
    "Şərq", "Şərq-Cənub-Şərq", "Cənub-Şərq", "Cənub-Cənub-Şərq",
    "Cənub", "Cənub-Cənub-Qərb", "Cənub-Qərb", "Qərb-Cənub-Qərb",
    "Qərb", "Qərb-Şimal-Qərb", "Şimal-Qərb", "Şimal-Şimal-Qərb",
  ];
  const idx = Math.round((Number(deg) % 360) / 22.5) % 16;
  return dirs[idx];
}

function describeUv(uv) {
  if (uv === undefined || uv === null || Number.isNaN(Number(uv))) return null;
  const n = Number(uv);
  const val = n.toFixed(1);
  if (n < 3) return `${val} (Aşağı)`;
  if (n < 6) return `${val} (Orta)`;
  if (n < 8) return `${val} (Yüksək)`;
  if (n < 11) return `${val} (Çox yüksək)`;
  return `${val} (Ekstremal)`;
}

function describeAqi(aqi) {
  if (aqi === undefined || aqi === null || Number.isNaN(Number(aqi))) return null;
  const n = Number(aqi);
  if (n <= 20) return `${n} — Çox yaxşı`;
  if (n <= 40) return `${n} — Yaxşı`;
  if (n <= 60) return `${n} — Orta`;
  if (n <= 80) return `${n} — Zəif`;
  if (n <= 100) return `${n} — Pis`;
  return `${n} — Çox pis`;
}

function getMoonPhaseInfo(date = new Date()) {
  const synodicMonth = 29.53058867;
  const knownNewMoon = Date.UTC(2024, 0, 11, 11, 57, 0);
  const daysSince = (date.getTime() - knownNewMoon) / 86400000;
  const phase = ((daysSince % synodicMonth) + synodicMonth) % synodicMonth;

  if (phase < 1.85) return "🌑 Yeni Ay";
  if (phase < 7.38) return "🌒 Artan Hilal";
  if (phase < 9.22) return "🌓 İlk Rüb";
  if (phase < 14.77) return "🌔 Artan Bədr";
  if (phase < 16.61) return "🌕 Bədr (Tam Ay)";
  if (phase < 22.15) return "🌖 Azalan Bədr";
  if (phase < 23.99) return "🌗 Son Rüb";
  if (phase < 29.53) return "🌘 Azalan Hilal";
  return "🌑 Yeni Ay";
}

function formatDayLabel(isoDate) {
  const days = ["Bazar", "B.e.", "Ç.a.", "Çərşənbə", "C.a.", "Cümə", "Şənbə"];
  const d = new Date(`${isoDate}T12:00:00Z`);
  const dayName = Number.isNaN(d.getTime()) ? "" : days[d.getUTCDay()];
  const shortDate = isoDate.slice(5).split("-").reverse().join(".");
  return dayName ? `${shortDate} (${dayName})` : shortDate;
}

function calcDaylightDuration(sunriseIso, sunsetIso) {
  if (!sunriseIso || !sunsetIso) return null;
  const s = new Date(sunriseIso).getTime();
  const e = new Date(sunsetIso).getTime();
  if (Number.isNaN(s) || Number.isNaN(e) || e <= s) return null;
  const totalMins = Math.round((e - s) / 60000);
  const h = Math.floor(totalMins / 60);
  const m = totalMins % 60;
  return `${h} saat ${m} dəq`;
}

function buildAlertsAndAdvice(cur, daily, air) {
  const alerts = [];
  const temp = Number(cur.temperature_2m);
  const feels = Number(cur.apparent_temperature);
  const wind = Number(cur.wind_speed_10m ?? 0);
  const gusts = Number(cur.wind_gusts_10m ?? wind);
  const code = Number(cur.weather_code);
  const maxUv = Number(daily?.uv_index_max?.[0] ?? 0);
  const aqi = Number(air?.european_aqi ?? 0);

  if (!Number.isNaN(temp) && temp <= 0) {
    alerts.push("❄️ *Şaxta / buzlanma riski:* İstilik geyimi seçin, yollarda sürüşkənliyə diqqət edin.");
  } else if (!Number.isNaN(temp) && temp >= 34) {
    alerts.push("🔥 *Yüksək temperatur:* Günorta saatlarında birbaşa günəşdən qorunun, maye qəbulunu artırın.");
  }

  if (gusts >= 50 || wind >= 35) {
    alerts.push(`💨 *Güclü külək (${gusts} km/saat):* Açıq sahələrdə, ağac və konstruksiyaların yaxınlığında ehtiyatlı olun.`);
  }

  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82) || code >= 95) {
    alerts.push("☔ *Yağıntı gözlənilir:* Çətir və ya suya davamlı üst geyimi faydalı olar.");
  } else if ((code >= 71 && code <= 77) || code === 85 || code === 86) {
    alerts.push("🌨 *Qar yağışı:* Görünüş və yol şəraiti dəyişə bilər, vaxt ehtiyatı ilə hərəkət edin.");
  }

  if (maxUv >= 7) {
    alerts.push(`☀️ *Yüksək UV (${maxUv.toFixed(1)}):* Günəş eynəyi və SPF qoruyucu istifadə edin.`);
  }

  if (aqi > 60) {
    alerts.push(`😷 *Hava keyfiyyəti orta/zəif (AQI ${aqi}):* Həssas şəxslər uzunmüddətli açıq hava fəaliyyətini məhdudlaşdıra bilər.`);
  }

  if (!alerts.length && !Number.isNaN(feels)) {
    alerts.push(`✅ *Sabit şərait:* Hazırda hiss olunan temperatur ${feels}°C-dir, xüsusi meteoroloji xəbərdarlıq yoxdur.`);
  }

  return alerts;
}

async function buildUltraReport(lat, lon, title, alternatives = []) {
  const weatherUrl =
    `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
    `&current=temperature_2m,relative_humidity_2m,apparent_temperature,dew_point_2m,precipitation,weather_code,cloud_cover,pressure_msl,wind_speed_10m,wind_direction_10m,wind_gusts_10m,visibility` +
    `&hourly=temperature_2m,apparent_temperature,precipitation_probability,precipitation,weather_code,wind_speed_10m` +
    `&daily=weather_code,temperature_2m_max,temperature_2m_min,apparent_temperature_max,apparent_temperature_min,sunrise,sunset,uv_index_max,precipitation_sum,precipitation_probability_max,wind_speed_10m_max` +
    `&forecast_days=7&timezone=auto`;

  const airUrl =
    `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat}&longitude=${lon}` +
    `&current=european_aqi,pm2_5,pm10,ozone&timezone=auto`;

  const [weatherRes, airRes] = await Promise.all([
    fetch(weatherUrl),
    fetch(airUrl).catch(() => null),
  ]);

  if (!weatherRes.ok) {
    throw new Error(`Weather API HTTP ${weatherRes.status}`);
  }

  const data = await weatherRes.json();
  let airCurrent = null;
  if (airRes && airRes.ok) {
    const airData = await airRes.json().catch(() => null);
    airCurrent = airData?.current || null;
  }

  const cur = data.current || {};
  const hourly = data.hourly || {};
  const daily = data.daily || {};

  const wDir = windDirection(cur.wind_direction_10m);
  const windParts = [`${cur.wind_speed_10m ?? "?"} km/saat`];
  if (wDir) windParts.push(`(${wDir})`);
  if (cur.wind_gusts_10m !== undefined && cur.wind_gusts_10m !== null) {
    windParts.push(`· şiddət: ${cur.wind_gusts_10m} km/saat`);
  }

  const lines = [
    `📍 *${esc(title)}*`,
    `${describeWeather(cur.weather_code)}`,
    `🕒 Yenilənmə: *${esc(String(cur.time || "").replace("T", " ").slice(0, 16))}*`,
    "",
    "🌡 *Hazırki Vəziyyət:*",
    `• Temperatur: *${cur.temperature_2m}°C* (hiss olunan: *${cur.apparent_temperature}°C*)`,
    `• Rütubət: *${cur.relative_humidity_2m}%* · Çiy nöqtəsi: *${cur.dew_point_2m ?? "?"}°C*`,
    `• Buludluluq: *${cur.cloud_cover ?? 0}%* · Yağıntı: *${cur.precipitation ?? 0} mm*`,
    `• Külək: *${esc(windParts.join(" "))}*`,
  ];

  if (cur.pressure_msl !== undefined && cur.pressure_msl !== null) {
    lines.push(`• Atmosfer təzyiqi: *${Math.round(cur.pressure_msl)} hPa*`);
  }
  if (cur.visibility !== undefined && cur.visibility !== null) {
    lines.push(`• Görünüş məsafəsi: *${(Number(cur.visibility) / 1000).toFixed(1)} km*`);
  }

  const uvText = describeUv(daily.uv_index_max?.[0]);
  const aqiText = describeAqi(airCurrent?.european_aqi);
  const sunriseStr = daily.sunrise?.[0] ? String(daily.sunrise[0]).slice(11, 16) : null;
  const sunsetStr = daily.sunset?.[0] ? String(daily.sunset[0]).slice(11, 16) : null;
  const daylightStr = calcDaylightDuration(daily.sunrise?.[0], daily.sunset?.[0]);
  const moonPhase = getMoonPhaseInfo();

  lines.push("", "🌿 *Atmosfer, Hava Keyfiyyəti və Astronomiya:*");
  if (aqiText) {
    const details = [];
    if (airCurrent?.pm2_5 !== undefined && airCurrent?.pm2_5 !== null) {
      details.push(`PM2.5: ${airCurrent.pm2_5}`);
    }
    if (airCurrent?.pm10 !== undefined && airCurrent?.pm10 !== null) {
      details.push(`PM10: ${airCurrent.pm10}`);
    }
    if (airCurrent?.ozone !== undefined && airCurrent?.ozone !== null) {
      details.push(`O₃: ${airCurrent.ozone}`);
    }
    const detStr = details.length ? ` (${details.join(", ")})` : "";
    lines.push(`• Hava keyfiyyəti (AQI): *${esc(aqiText)}*${esc(detStr)}`);
  }
  if (uvText) {
    lines.push(`• Maksimum UV indeksi: *${esc(uvText)}*`);
  }
  if (sunriseStr && sunsetStr) {
    const durPart = daylightStr ? ` · Uzunluq: *${esc(daylightStr)}*` : "";
    lines.push(`• Günəş: 🌅 *${esc(sunriseStr)}* — 🌇 *${esc(sunsetStr)}*${durPart}`);
  }
  lines.push(`• Ay fazası: *${esc(moonPhase)}*`);

  const alerts = buildAlertsAndAdvice(cur, daily, airCurrent);
  if (alerts.length) {
    lines.push("", "⚡ *Analiz və Tövsiyələr:*");
    for (const a of alerts) {
      lines.push(`• ${a}`);
    }
  }

  if (hourly.time?.length && hourly.temperature_2m?.length) {
    const nowStr = cur.time || "";
    let startIdx = hourly.time.findIndex((t) => t >= nowStr);
    if (startIdx < 0) startIdx = 0;

    const offsets = [0, 3, 6, 9, 12, 18, 24];
    const indices = offsets.map((o) => startIdx + o).filter((i) => i < hourly.time.length);

    if (indices.length) {
      lines.push("", "🕒 *Yaxın Saatların Proqnozu:*");
      for (const idx of indices) {
        const hm = String(hourly.time[idx]).slice(11, 16);
        const tVal = hourly.temperature_2m[idx];
        const wCode = hourly.weather_code?.[idx];
        const icon = wCode !== undefined ? describeWeather(wCode).split(" ")[0] : "•";
        const pop = hourly.precipitation_probability?.[idx];
        const windH = hourly.wind_speed_10m?.[idx];
        const popStr = pop !== undefined && pop !== null ? ` · 💧 ${pop}%` : "";
        const windStr = windH !== undefined && windH !== null ? ` · 💨 ${Math.round(windH)} km/s` : "";
        lines.push(`${icon} *${esc(hm)}* — *${tVal}°C*${esc(popStr)}${esc(windStr)}`);
      }
    }
  }

  if (daily.time?.length) {
    lines.push("", "📅 *7 Günlük Ətraflı Proqnoz:*");
    for (let i = 0; i < daily.time.length; i++) {
      const label = formatDayLabel(daily.time[i]);
      const minT = daily.temperature_2m_min?.[i];
      const maxT = daily.temperature_2m_max?.[i];
      const rainSum = daily.precipitation_sum?.[i] ?? 0;
      const popMax = daily.precipitation_probability_max?.[i];
      const maxWind = daily.wind_speed_10m_max?.[i];
      const cond = describeWeather(daily.weather_code?.[i]);
      const popPart = popMax !== undefined && popMax !== null ? ` · 💧 ${popMax}%` : "";
      const windPart = maxWind !== undefined && maxWind !== null ? ` · 💨 ${Math.round(maxWind)} km/s` : "";
      lines.push(
        `• *${esc(label)}*: *${minT}° / ${maxT}°C* · ${cond} · 🌧 ${rainSum} mm${esc(popPart)}${esc(windPart)}`
      );
    }
  }

  if (alternatives.length > 0) {
    const altNames = alternatives.slice(0, 4).map((p) => formatPlaceTitle(p));
    lines.push("", `🔎 *Digər uyğun yerlər:* ${esc(altNames.join(" | "))}`);
  }

  return lines.join("\n");
}

function esc(str) {
  return String(str ?? "").replace(/([_*`\[])/g, "\\$1");
}

function splitMessage(text, maxLen = 3900) {
  if (text.length <= maxLen) return [text];
  const chunks = [];
  const paragraphs = text.split("\n\n");
  let current = "";

  for (const para of paragraphs) {
    const block = current ? `${current}\n\n${para}` : para;
    if (block.length <= maxLen) {
      current = block;
    } else {
      if (current) {
        chunks.push(current);
        current = "";
      }
      if (para.length <= maxLen) {
        current = para;
      } else {
        const lines = para.split("\n");
        for (const line of lines) {
          const next = current ? `${current}\n${line}` : line;
          if (next.length <= maxLen) {
            current = next;
          } else {
            if (current) chunks.push(current);
            current = line.slice(0, maxLen);
          }
        }
      }
    }
  }

  if (current) chunks.push(current);
  return chunks;
}

async function sendSmartMessage(token, chatId, text) {
  const parts = splitMessage(text);
  for (const part of parts) {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: part,
        parse_mode: "Markdown",
      }),
    });

    if (!res.ok) {
      const plain = part.replace(/\\([_*`\[])/g, "$1").replace(/[*`]/g, "");
      await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: chatId,
          text: plain,
        }),
      });
    }
  }
}
