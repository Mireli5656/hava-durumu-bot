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

    const accuKey = env.ACCUWEATHER_API_KEY;
    if (!accuKey) {
      return new Response("Missing ACCUWEATHER_API_KEY", { status: 500 });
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
        "Salam! AccuWeather əsaslı hava botuna xoş gəlmisiniz.",
        "Sadəcə şəhər, rayon və ya kənd adı yazın (məsələn: *İmişli*, *Bakı*, *Şəki*, *Quba*).",
        "Bot *RealFeel™*, cari göstəricilər, yaxın saatlar və 5 günlük proqnozu göndərəcək.",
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
      const locations = await searchAccuLocations(query, accuKey);
      if (!locations.length) {
        await sendMessage(
          env.BOT_TOKEN,
          chatId,
          `"${esc(query)}" üzrə AccuWeather-də məkan tapılmadı.`
        );
        return new Response("OK", { status: 200 });
      }

      const primary = locations[0];
      const title = formatAccuTitle(primary);
      const report = await buildAccuReport(
        primary.Key,
        title,
        accuKey,
        locations.slice(1)
      );

      await sendMessage(env.BOT_TOKEN, chatId, report);
    } catch (err) {
      const errMsg = String(err?.message || "");
      if (errMsg.includes("401") || errMsg.includes("403")) {
        await sendMessage(
          env.BOT_TOKEN,
          chatId,
          "AccuWeather API açarı ilə bağlı icazə xətası var. `ACCUWEATHER_API_KEY` dəyərini yoxlayın."
        );
      } else if (errMsg.includes("503") || errMsg.includes("429")) {
        await sendMessage(
          env.BOT_TOKEN,
          chatId,
          "AccuWeather sorğu limiti dolub və ya xidmət müvəqqəti məhdudlaşıb. Bir az sonra yenidən yoxlayın."
        );
      } else {
        await sendMessage(
          env.BOT_TOKEN,
          chatId,
          "AccuWeather məlumatı alınarkən xəta baş verdi. Bir az sonra yenidən yoxlayın."
        );
      }
    }

    return new Response("OK", { status: 200 });
  },
};

function formatAccuTitle(loc) {
  const name = loc?.LocalizedName || loc?.EnglishName || "";
  const region = loc?.AdministrativeArea?.LocalizedName || loc?.AdministrativeArea?.EnglishName || "";
  const country = loc?.Country?.LocalizedName || loc?.Country?.EnglishName || "";

  return [name, region, country]
    .filter(Boolean)
    .filter((v, i, arr) => arr.indexOf(v) === i)
    .join(", ");
}

async function searchAccuLocations(query, apiKey) {
  const candidates = [query];
  if (!/azərbaycan|azerbaijan/i.test(query)) {
    candidates.push(`${query} Azerbaijan`);
  }

  for (const q of candidates) {
    const url =
      `https://dataservice.accuweather.com/locations/v1/cities/search` +
      `?apikey=${encodeURIComponent(apiKey)}&q=${encodeURIComponent(q)}&language=az&details=false`;

    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`Location search failed: ${res.status}`);
    }

    const list = await res.json();
    if (Array.isArray(list) && list.length > 0) {
      const azFirst = [
        ...list.filter((item) => item?.Country?.ID === "AZ"),
        ...list.filter((item) => item?.Country?.ID !== "AZ"),
      ];
      const seen = new Set();
      return azFirst.filter((item) => {
        if (!item?.Key || seen.has(item.Key)) return false;
        seen.add(item.Key);
        return true;
      });
    }
  }

  return [];
}

function weatherEmoji(iconNum) {
  const n = Number(iconNum);
  if ([1, 2, 30, 33, 34].includes(n)) return "☀️";
  if ([3, 4, 5, 35, 36, 37].includes(n)) return "⛅";
  if ([6, 7, 8, 38].includes(n)) return "☁️";
  if ([11].includes(n)) return "🌫";
  if ([12, 13, 14, 18, 26, 39, 40].includes(n)) return "🌧";
  if ([15, 16, 17, 41, 42].includes(n)) return "⛈";
  if ([19, 20, 21, 22, 23, 24, 25, 29, 43, 44].includes(n)) return "❄️";
  return "🌡";
}

function formatDayShort(dateStr) {
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return String(dateStr).slice(0, 10);
  const days = ["Bazar", "B.e.", "Ç.a.", "Çərşənbə", "C.a.", "Cümə", "Şənbə"];
  const day = String(d.getDate()).padStart(2, "0");
  const month = String(d.getMonth() + 1).padStart(2, "0");
  return `${day}.${month} (${days[d.getDay()]})`;
}

async function buildAccuReport(locationKey, title, apiKey, alternatives = []) {
  const currentUrl =
    `https://dataservice.accuweather.com/currentconditions/v1/${encodeURIComponent(locationKey)}` +
    `?apikey=${encodeURIComponent(apiKey)}&language=az&details=true`;

  const hourlyUrl =
    `https://dataservice.accuweather.com/forecasts/v1/hourly/12hour/${encodeURIComponent(locationKey)}` +
    `?apikey=${encodeURIComponent(apiKey)}&language=az&details=true&metric=true`;

  const dailyUrl =
    `https://dataservice.accuweather.com/forecasts/v1/daily/5day/${encodeURIComponent(locationKey)}` +
    `?apikey=${encodeURIComponent(apiKey)}&language=az&details=true&metric=true`;

  const [curRes, hrRes, dayRes] = await Promise.all([
    fetch(currentUrl),
    fetch(hourlyUrl).catch(() => null),
    fetch(dailyUrl).catch(() => null),
  ]);

  if (!curRes.ok) {
    throw new Error(`Current conditions failed: ${curRes.status}`);
  }

  const curArr = await curRes.json();
  const cur = Array.isArray(curArr) ? curArr[0] : null;
  if (!cur) {
    throw new Error("Empty current conditions");
  }

  const tempC = cur.Temperature?.Metric?.Value;
  const realFeelC = cur.RealFeelTemperature?.Metric?.Value;
  const humidity = cur.RelativeHumidity;
  const windSpeed = cur.Wind?.Speed?.Metric?.Value;
  const windDir = cur.Wind?.Direction?.Localized || "";
  const gustSpeed = cur.WindGust?.Speed?.Metric?.Value;
  const pressure = cur.Pressure?.Metric?.Value;
  const visibility = cur.Visibility?.Metric?.Value;
  const precip1h = cur.PrecipitationSummary?.PastHour?.Metric?.Value;
  const uvText = cur.UVIndexText || (cur.UVIndex !== undefined ? `${cur.UVIndex}` : null);
  const icon = weatherEmoji(cur.WeatherIcon);

  const lines = [
    `📍 *${esc(title)}*`,
    `${icon} ${esc(cur.WeatherText || "Hava məlumatı")}`,
    "",
    "📊 *Hazırki Vəziyyət (AccuWeather):*",
  ];

  if (tempC !== undefined) {
    const rfPart = realFeelC !== undefined ? ` (RealFeel™: *${realFeelC}°C*)` : "";
    lines.push(`• Temperatur: *${tempC}°C*${rfPart}`);
  }
  if (humidity !== undefined && humidity !== null) {
    lines.push(`• Rütubət: *${humidity}%*`);
  }
  if (windSpeed !== undefined) {
    const dirPart = windDir ? ` (${windDir})` : "";
    const gustPart = gustSpeed ? `, şiddəti ${gustSpeed} km/saat` : "";
    lines.push(`• Külək: *${windSpeed} km/saat*${esc(dirPart)}${esc(gustPart)}`);
  }
  if (precip1h !== undefined && precip1h !== null) {
    lines.push(`• Son 1 saat yağıntı: *${precip1h} mm*`);
  }
  if (pressure !== undefined && pressure !== null) {
    lines.push(`• Təzyiq: *${Math.round(pressure)} mb*`);
  }
  if (visibility !== undefined && visibility !== null) {
    lines.push(`• Görünüş məsafəsi: *${visibility} km*`);
  }
  if (uvText) {
    lines.push(`• UV indeksi: *${esc(uvText)}*`);
  }

  if (hrRes && hrRes.ok) {
    const hrList = await hrRes.json().catch(() => []);
    if (Array.isArray(hrList) && hrList.length > 0) {
      lines.push("", "🕒 *Yaxın Saatlar:*");
      const indexes = [0, 2, 5, 8, 11].filter((i) => i < hrList.length);
      for (const idx of indexes) {
        const item = hrList[idx];
        const dt = new Date(item.DateTime);
        const hm = Number.isNaN(dt.getTime())
          ? String(item.DateTime || "").slice(11, 16)
          : `${String(dt.getHours()).padStart(2, "0")}:${String(dt.getMinutes()).padStart(2, "0")}`;
        const hTemp = item.Temperature?.Value;
        const pop = item.PrecipitationProbability;
        const hIcon = weatherEmoji(item.WeatherIcon);
        const popPart = pop !== undefined && pop !== null ? ` · 💧 ${pop}%` : "";
        lines.push(`${hIcon} ${esc(hm)} — *${hTemp}°C*${esc(popPart)}`);
      }
    }
  }

  if (dayRes && dayRes.ok) {
    const dayData = await dayRes.json().catch(() => null);
    const forecasts = dayData?.DailyForecasts;
    if (Array.isArray(forecasts) && forecasts.length > 0) {
      lines.push("", "📅 *5 Günlük Proqnoz:*");
      for (const f of forecasts) {
        const label = formatDayShort(f.Date);
        const minT = f.Temperature?.Minimum?.Value;
        const maxT = f.Temperature?.Maximum?.Value;
        const dayPhrase = f.Day?.IconPhrase || "";
        const rainProb = f.Day?.PrecipitationProbability;
        const dIcon = weatherEmoji(f.Day?.Icon);
        const probPart = rainProb !== undefined && rainProb !== null ? ` · 💧 ${rainProb}%` : "";
        lines.push(`• *${esc(label)}*: ${minT}° / ${maxT}°C · ${dIcon} ${esc(dayPhrase)}${esc(probPart)}`);
      }
    }
  }

  if (alternatives.length > 0) {
    const altNames = alternatives.slice(0, 3).map((p) => formatAccuTitle(p));
    lines.push("", `🔎 *Digər uyğun yerlər:* ${esc(altNames.join(" | "))}`);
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
