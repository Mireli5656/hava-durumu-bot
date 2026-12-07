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
    if (!msg?.chat?.id) {
      return new Response("OK", { status: 200 });
    }

    const chatId = msg.chat.id;

    if (msg.location?.latitude && msg.location?.longitude) {
      try {
        const reply = await getForecastReport(
          msg.location.latitude,
          msg.location.longitude,
          "Seçilmiş konum"
        );
        await sendMessage(env.BOT_TOKEN, chatId, reply);
      } catch {
        await sendMessage(env.BOT_TOKEN, chatId, "Konum üzrə hava məlumatı alınmadı.");
      }
      return new Response("OK", { status: 200 });
    }

    if (!msg.text) {
      return new Response("OK", { status: 200 });
    }

    const text = msg.text.trim();

    if (text === "/start" || text === "/help") {
      const helpText = [
        "Salam! Hava proqnozunu öyrənmək üçün:",
        "• Şəhər və ya rayon adı yazın (məsələn: İmişli, Bakı, Gəncə)",
        "• Aşağıdakı düymə ilə konumunuzu göndərin",
        "• Və ya `/hava Şəki` kimi əmrdən istifadə edin",
      ].join("\n");

      await sendMessage(env.BOT_TOKEN, chatId, helpText, {
        keyboard: [
          [{ text: "📍 Konum göndər", request_location: true }],
          [{ text: "İmişli" }, { text: "Bakı" }, { text: "Gəncə" }],
        ],
        resize_keyboard: true,
      });
      return new Response("OK", { status: 200 });
    }

    const city = text.replace(/^\/hava\s*/i, "").trim();
    if (!city) {
      await sendMessage(env.BOT_TOKEN, chatId, "Zəhmət olmasa şəhər və ya rayon adı yazın.");
      return new Response("OK", { status: 200 });
    }

    try {
      const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=az&format=json`;
      const geoRes = await fetch(geoUrl);
      const geoData = await geoRes.json();

      if (!geoData.results || geoData.results.length === 0) {
        await sendMessage(env.BOT_TOKEN, chatId, `"${city}" üzrə məkan tapılmadı.`);
        return new Response("OK", { status: 200 });
      }

      const place = geoData.results[0];
      const title = [place.name, place.admin1, place.country].filter(Boolean).join(", ");
      const reply = await getForecastReport(place.latitude, place.longitude, title);
      await sendMessage(env.BOT_TOKEN, chatId, reply);
    } catch {
      await sendMessage(env.BOT_TOKEN, chatId, "Hava məlumatını alarkən xəta baş verdi.");
    }

    return new Response("OK", { status: 200 });
  },
};

function describeWeather(code) {
  if (code === 0) return "☀️ Açıq səma";
  if (code >= 1 && code <= 2) return "🌤 Az buludlu";
  if (code === 3) return "☁️ Buludlu";
  if (code === 45 || code === 48) return "🌫 Dumanlı";
  if (code >= 51 && code <= 57) return "🌦 Çiskinli yağış";
  if (code >= 61 && code <= 67) return "🌧 Yağışlı";
  if (code >= 71 && code <= 77) return "❄️ Qarlı";
  if (code >= 80 && code <= 82) return "🌦 Leysan / qısa yağış";
  if (code >= 85 && code <= 86) return "🌨 Qar yağışı";
  if (code >= 95) return "⛈ İldırımlı / tufanlı";
  return "🌡 Dəyişkən hava";
}

async function getForecastReport(lat, lon, title) {
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
    `&current=temperature_2m,relative_humidity_2m,apparent_temperature,wind_speed_10m,weather_code` +
    `&daily=weather_code,temperature_2m_max,temperature_2m_min&forecast_days=3&timezone=auto`;

  const res = await fetch(url);
  const data = await res.json();
  const cur = data.current;
  const daily = data.daily;

  const lines = [
    `📍 *${title}*`,
    `${describeWeather(cur.weather_code)}`,
    `🌡 Temperatur: *${cur.temperature_2m}°C* (hiss olunan: ${cur.apparent_temperature}°C)`,
    `💧 Rütubət: ${cur.relative_humidity_2m}%`,
    `💨 Külək: ${cur.wind_speed_10m} km/saat`,
  ];

  if (daily?.time?.length) {
    lines.push("", "📅 *3 Günlük Proqnoz:*");
    for (let i = 0; i < daily.time.length; i++) {
      const dateStr = daily.time[i];
      const minT = daily.temperature_2m_min[i];
      const maxT = daily.temperature_2m_max[i];
      const cond = describeWeather(daily.weather_code[i]);
      lines.push(`• ${dateStr}: ${minT}°C / ${maxT}°C — ${cond}`);
    }
  }

  return lines.join("\n");
}

async function sendMessage(token, chatId, text, replyMarkup = null) {
  const payload = {
    chat_id: chatId,
    text,
    parse_mode: "Markdown",
  };

  if (replyMarkup) {
    payload.reply_markup = replyMarkup;
  }

  await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}
