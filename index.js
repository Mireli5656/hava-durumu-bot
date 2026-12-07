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
      await sendMessage(
        env.BOT_TOKEN,
        chatId,
        "Salam! Sadəcə şəhər, rayon və ya kənd adı yazın (məsələn: *İmişli*, *Bakı*, *Şəki*, *Lənkəran*) — ətraflı hava məlumatını göndərim."
      );
      return new Response("OK", { status: 200 });
    }

    const query = text.replace(/^\/hava\s*/i, "").trim();
    if (!query) {
      await sendMessage(env.BOT_TOKEN, chatId, "Zəhmət olmasa şəhər və ya rayon adı yazın.");
      return new Response("OK", { status: 200 });
    }

    try {
      const place = await findPlace(query);
      if (!place) {
        await sendMessage(
          env.BOT_TOKEN,
          chatId,
          `"${esc(query)}" üzrə məkan tapılmadı. Adı dəqiqləşdirib yenidən yazın.`
        );
        return new Response("OK", { status: 200 });
      }

      const title = [place.name, place.admin1, place.country]
        .filter(Boolean)
        .filter((v, i, arr) => arr.indexOf(v) === i)
        .join(", ");

      const report = await getDetailedWeather(place.latitude, place.longitude, title);
      await sendMessage(env.BOT_TOKEN, chatId, report);
    } catch {
      await sendMessage(
        env.BOT_TOKEN,
        chatId,
        "Hava məlumatı alınarkən xəta baş verdi. Bir az sonra yenidən yoxlayın."
      );
    }

    return new Response("OK", { status: 200 });
  },
};

async function findPlace(query) {
  const candidates = [query];
  if (!/azərbaycan|azerbaijan/i.test(query)) {
    candidates.push(`${query} Azerbaijan`);
  }

  for (const name of candidates) {
    const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=1&language=az&format=json`;
    const res = await fetch(url);
    if (!res.ok) continue;
    const data = await res.json();
    if (data?.results?.length > 0) {
      return data.results[0];
    }
  }

  return null;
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
  const dirs = ["Ş", "ŞŞQ", "ŞQ", "EŞQ", "Şərq", "CŞQ", "CQ", "CCQ", "C", "CCQ", "CQ", "CQ", "Q", "QQQ", "QQ", "ŞQQ"];
  const idx = Math.round(((Number(deg) % 360) / 22.5)) % 16;
  return dirs[idx];
}

async function getDetailedWeather(lat, lon, title) {
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
    `&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,pressure_msl,wind_speed_10m,wind_direction_10m` +
    `&hourly=temperature_2m,precipitation_probability,weather_code` +
    `&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max` +
    `&forecast_days=3&timezone=auto`;

  const res = await fetch(url);
  if (!res.ok) throw new Error("Weather fetch failed");
  const data = await res.json();

  const cur = data.current || {};
  const hourly = data.hourly || {};
  const daily = data.daily || {};

  const wDir = windDirection(cur.wind_direction_10m);
  const windText = wDir ? `${cur.wind_speed_10m} km/saat (${wDir})` : `${cur.wind_speed_10m} km/saat`;

  const lines = [
    `📍 *${esc(title)}*`,
    `${describeWeather(cur.weather_code)}`,
    "",
    "📊 *Hazırki Vəziyyət:*",
    `• Temperatur: *${cur.temperature_2m}°C* (hiss olunan: *${cur.apparent_temperature}°C*)`,
    `• Rütubət: *${cur.relative_humidity_2m}%*`,
    `• Külək: *${esc(windText)}*`,
    `• Yağıntı: *${cur.precipitation ?? 0} mm*`,
  ];

  if (cur.pressure_msl !== undefined && cur.pressure_msl !== null) {
    lines.push(`• Təzyiq: *${Math.round(cur.pressure_msl)} hPa*`);
  }

  if (hourly.time?.length && hourly.temperature_2m?.length) {
    const nowStr = cur.time || "";
    let startIdx = hourly.time.findIndex((t) => t >= nowStr);
    if (startIdx < 0) startIdx = 0;

    const steps = [0, 3, 6, 9].map((offset) => startIdx + offset).filter((i) => i < hourly.time.length);
    if (steps.length > 0) {
      lines.push("", "🕒 *Yaxın Saatlar:*");
      for (const idx of steps) {
        const hm = String(hourly.time[idx]).slice(11, 16);
        const temp = hourly.temperature_2m[idx];
        const pop = hourly.precipitation_probability?.[idx];
        const popPart = pop !== undefined && pop !== null ? ` · 💧 ${pop}%` : "";
        lines.push(`• ${esc(hm)} — *${temp}°C*${esc(popPart)}`);
      }
    }
  }

  if (daily.time?.length) {
    lines.push("", "📅 *3 Günlük Proqnoz:*");
    for (let i = 0; i < daily.time.length; i++) {
      const dateStr = daily.time[i];
      const minT = daily.temperature_2m_min?.[i];
      const maxT = daily.temperature_2m_max?.[i];
      const rainSum = daily.precipitation_sum?.[i] ?? 0;
      const cond = describeWeather(daily.weather_code?.[i]);
      lines.push(`• *${esc(dateStr)}*: ${minT}°C / ${maxT}°C · ${cond} · 🌧 ${rainSum} mm`);
    }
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
