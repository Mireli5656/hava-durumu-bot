export default {
  async fetch(request, env) {
    if (request.method !== "POST") {
      return new Response("Worker is running", { status: 200 });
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
      const intro = [
        "Salam! Sadəcə şəhər, rayon və ya kənd adı yazın:",
        "• Məsələn: *İmişli*, *Bakı*, *Şəki*, *Xınalıq*, *Quba*",
        "• Eyni adlı bir neçə yer varsa, rayonu da əlavə edə bilərsiniz (məsələn: *Qaradonlu İmişli*)",
        "",
        "Bot avtomatik olaraq cari hava, UV, hava keyfiyyəti (AQI), günəş saatları, yaxın saatlar və 7 günlük proqnozu göstərəcək.",
      ].join("\n");

      await sendMessage(env.BOT_TOKEN, chatId, intro);
      return new Response("OK", { status: 200 });
    }

    const query = text.replace(/^\/hava\s*/i, "").trim();
    if (!query) {
      await sendMessage(env.BOT_TOKEN, chatId, "Zəhmət olmasa şəhər, rayon və ya kənd adı yazın.");
      return new Response("OK", { status: 200 });
    }

    try {
      const matches = await searchPlaces(query);
      if (!matches.length) {
        await sendMessage(
          env.BOT_TOKEN,
          chatId,
          `"${esc(query)}" üzrə məkan tapılmadı. Adı dəqiqləşdirib yenidən yazın.`
        );
        return new Response("OK", { status: 200 });
      }

      const primary = matches[0];
      const title = formatPlaceTitle(primary);
      const report = await buildFullReport(primary.latitude, primary.longitude, title, matches.slice(1));
      await sendMessage(env.BOT_TOKEN, chatId, report);
    } catch {
      await sendMessage(
        env.BOT_TOKEN,
        chatId,
        "Hava məlumatı alınarkən müvəqqəti xəta baş verdi. Bir az sonra yenidən yoxlayın."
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

async function searchPlaces(query) {
  const candidates = [query];
  if (!/azərbaycan|azerbaijan/i.test(query)) {
    candidates.push(`${query} Azerbaijan`);
  }

  for (const name of candidates) {
    const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=5&language=az&format=json`;
    const res = await fetch(url);
    if (!res.ok) continue;
    const data = await res.json();
    if (data?.results?.length > 0) {
      const azFirst = [
        ...data.results.filter((r) => r.country_code === "AZ"),
        ...data.results.filter((r) => r.country_code !== "AZ"),
      ];
      const seen = new Set();
      return azFirst.filter((item) => {
        const key = `${item.name}|${item.admin1}|${item.country_code}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    }
  }

  return [];
}

function describeWeather(code) {
  if (code === 0) return "☀️ Açıq səma";
  if (code === 1) return "🌤 Əsasən aydın";
  if (code === 2) return "⛅ Qismən buludlu";
  if (code === 3) return "☁️ Tutqun / buludlu";
  if (code === 45 || code === 48) return "🌫 Duman / çən";
  if (code >= 51 && code <= 55) return "🌦 Çiskin";
  if (code === 56 || code === 57) return "🌧 Donan çiskin";
  if (code === 61) return "🌦 Yüngül yağış";
  if (code === 63) return "🌧 Mülayim yağış";
  if (code === 65) return "🌧 Güclü yağış";
  if (code === 66 || code === 67) return "🌨 Donan yağış";
  if (code === 71) return "❄️ Yüngül qar";
  if (code === 73) return "❄️ Mülayim qar";
  if (code === 75) return "❄️ Güclü qar";
  if (code === 77) return "🌨 Qar dənələri";
  if (code >= 80 && code <= 82) return "🌦 Leysan yağış";
  if (code === 85 || code === 86) return "🌨 Qar leysanı";
  if (code >= 95) return "⛈ İldırım və tufan";
  return "🌡 Dəyişkən hava";
}

function windDirection(deg) {
  if (deg === undefined || deg === null || Number.isNaN(Number(deg))) return "";
  const dirs = ["Şimal", "Şm-Şq", "Şm-Şq", "Şq-Şm", "Şərq", "C-Şq", "C-Şq", "C-Şq", "Cənub", "C-Q", "C-Q", "C-Q", "Qərb", "Şm-Q", "Şm-Q", "Şm-Q"];
  const idx = Math.round(((Number(deg) % 360) / 22.5)) % 16;
  return dirs[idx];
}

function describeAqi(aqi) {
  if (aqi === undefined || aqi === null) return null;
  if (aqi <= 20) return `${aqi} (Çox yaxşı)`;
  if (aqi <= 40) return `${aqi} (Yaxşı)`;
  if (aqi <= 60) return `${aqi} (Orta)`;
  if (aqi <= 80) return `${aqi} (Zəif)`;
  if (aqi <= 100) return `${aqi} (Pis)`;
  return `${aqi} (Çox pis)`;
}

function describeUv(uv) {
  if (uv === undefined || uv === null) return null;
  const val = Number(uv).toFixed(1);
  if (uv < 3) return `${val} (Aşağı)`;
  if (uv < 6) return `${val} (Orta)`;
  if (uv < 8) return `${val} (Yüksək)`;
  if (uv < 11) return `${val} (Çox yüksək)`;
  return `${val} (Ekstremal)`;
}

function formatDayLabel(isoDate) {
  const days = ["Bazar", "B.e.", "Ç.a.", "Çərşənbə", "C.a.", "Cümə", "Şənbə"];
  const d = new Date(`${isoDate}T12:00:00Z`);
  const dayName = Number.isNaN(d.getTime()) ? "" : days[d.getUTCDay()];
  const shortDate = isoDate.slice(5).split("-").reverse().join(".");
  return dayName ? `${shortDate} (${dayName})` : shortDate;
}

function buildAdvice(cur, todayMaxUv) {
  const tips = [];
  const temp = Number(cur.temperature_2m);
  const gusts = Number(cur.wind_gusts_10m ?? cur.wind_speed_10m ?? 0);
  const code = Number(cur.weather_code);

  if (!Number.isNaN(temp) && temp <= 0) {
    tips.push("Şaxta var, isti geyinin və yollarda buzlanmaya diqqət edin.");
  } else if (!Number.isNaN(temp) && temp >= 33) {
    tips.push("İsti hava gözlənilir, bol su için və günorta günəşindən qorunun.");
  }

  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82) || code >= 95) {
    tips.push("Yağıntı ehtimalı var, çətir götürmək faydalı olar.");
  } else if ((code >= 71 && code <= 77) || code === 85 || code === 86) {
    tips.push("Qar yağışı müşahidə olunur, sürüşkən yollara diqqət edin.");
  }

  if (gusts >= 45) {
    tips.push("Güclü külək əsir, açıq ərazilərdə ehtiyatlı olun.");
  }

  if (todayMaxUv !== null && todayMaxUv >= 6) {
    tips.push("UV indeksi yüksəkdir, günəş eynəyi və qoruyucu krem məsləhətdir.");
  }

  return tips.length ? tips[0] : null;
}

async function buildFullReport(lat, lon, title, alternatives = []) {
  const weatherUrl =
    `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
    `&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,cloud_cover,pressure_msl,wind_speed_10m,wind_direction_10m,wind_gusts_10m,visibility` +
    `&hourly=temperature_2m,precipitation_probability,weather_code` +
    `&daily=weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,uv_index_max,precipitation_sum,precipitation_probability_max` +
    `&forecast_days=7&timezone=auto`;

  const airUrl =
    `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat}&longitude=${lon}` +
    `&current=european_aqi,pm2_5,pm10&timezone=auto`;

  const [weatherRes, airRes] = await Promise.all([
    fetch(weatherUrl),
    fetch(airUrl).catch(() => null),
  ]);

  if (!weatherRes.ok) throw new Error("Weather fetch failed");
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
  const gustsText = cur.wind_gusts_10m ? `, şiddəti ${cur.wind_gusts_10m} km/saat` : "";
  const windText = `${cur.wind_speed_10m} km/saat${wDir ? ` (${wDir})` : ""}${gustsText}`;

  const lines = [
    `📍 *${esc(title)}*`,
    `${describeWeather(cur.weather_code)}`,
    "",
    "📊 *Hazırki Hava Göstəriciləri:*",
    `• Temperatur: *${cur.temperature_2m}°C* (hiss olunan: *${cur.apparent_temperature}°C*)`,
    `• Rütubət: *${cur.relative_humidity_2m}%* · Buludluluq: *${cur.cloud_cover ?? 0}%*`,
    `• Külək: *${esc(windText)}*`,
    `• Yağıntı: *${cur.precipitation ?? 0} mm*`,
  ];

  if (cur.pressure_msl !== undefined && cur.pressure_msl !== null) {
    lines.push(`• Atmosfer təzyiqi: *${Math.round(cur.pressure_msl)} hPa*`);
  }

  if (cur.visibility !== undefined && cur.visibility !== null) {
    const visKm = (Number(cur.visibility) / 1000).toFixed(1);
    lines.push(`• Görünüş məsafəsi: *${visKm} km*`);
  }

  const todayUv = daily.uv_index_max?.[0] ?? null;
  const uvLabel = describeUv(todayUv);
  const aqiLabel = describeAqi(airCurrent?.european_aqi);

  if (uvLabel || aqiLabel) {
    lines.push("", "🌿 *Atmosfer və Günəş:*");
    if (aqiLabel) {
      const pmPart =
        airCurrent?.pm2_5 !== undefined && airCurrent?.pm10 !== undefined
          ? ` (PM2.5: ${airCurrent.pm2_5}, PM10: ${airCurrent.pm10})`
          : "";
      lines.push(`• Hava keyfiyyəti (AQI): *${esc(aqiLabel)}*${esc(pmPart)}`);
    }
    if (uvLabel) {
      lines.push(`• Maksimum UV indeksi: *${esc(uvLabel)}*`);
    }
    if (daily.sunrise?.[0] && daily.sunset?.[0]) {
      const sr = String(daily.sunrise[0]).slice(11, 16);
      const ss = String(daily.sunset[0]).slice(11, 16);
      lines.push(`• Günəş: 🌅 *${esc(sr)}* — 🌇 *${esc(ss)}*`);
    }
  }

  const advice = buildAdvice(cur, todayUv);
  if (advice) {
    lines.push("", `💡 *Qeyd:* ${esc(advice)}`);
  }

  if (hourly.time?.length && hourly.temperature_2m?.length) {
    const nowStr = cur.time || "";
    let startIdx = hourly.time.findIndex((t) => t >= nowStr);
    if (startIdx < 0) startIdx = 0;

    const steps = [0, 3, 6, 9, 12]
      .map((offset) => startIdx + offset)
      .filter((i) => i < hourly.time.length);

    if (steps.length > 0) {
      lines.push("", "🕒 *Yaxın Saatlar:*");
      for (const idx of steps) {
        const hm = String(hourly.time[idx]).slice(11, 16);
        const temp = hourly.temperature_2m[idx];
        const pop = hourly.precipitation_probability?.[idx];
        const wCode = hourly.weather_code?.[idx];
        const icon = wCode !== undefined ? describeWeather(wCode).split(" ")[0] : "•";
        const popPart = pop !== undefined && pop !== null ? ` · 💧 ${pop}%` : "";
        lines.push(`${icon} ${esc(hm)} — *${temp}°C*${esc(popPart)}`);
      }
    }
  }

  if (daily.time?.length) {
    lines.push("", "📅 *7 Günlük Proqnoz:*");
    for (let i = 0; i < daily.time.length; i++) {
      const label = formatDayLabel(daily.time[i]);
      const minT = daily.temperature_2m_min?.[i];
      const maxT = daily.temperature_2m_max?.[i];
      const rainSum = daily.precipitation_sum?.[i] ?? 0;
      const popMax = daily.precipitation_probability_max?.[i];
      const cond = describeWeather(daily.weather_code?.[i]);
      const popText = popMax !== undefined && popMax !== null ? ` (${popMax}%)` : "";
      lines.push(`• *${esc(label)}*: ${minT}° / ${maxT}°C · ${cond} · 🌧 ${rainSum} mm${esc(popText)}`);
    }
  }

  if (alternatives.length > 0) {
    const altNames = alternatives.slice(0, 3).map((p) => formatPlaceTitle(p));
    lines.push("", `🔎 *Oxşar nəticələr:* ${esc(altNames.join(" | "))}`);
  }

  return lines.join("\n");
}

function esc(str) {
  return String(str ?? "").replace(/([_*`\[])/g, "\\$1");
}

async function sendMessage(token, chatId, text) {
  await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text,
      parse_mode: "Markdown",
    }),
  });
}
