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
        const reply = await getWeather(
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
      await sendMessage(
        env.BOT_TOKEN,
        chatId,
        "Salam! Şəhər və ya rayon adı yazın (məsələn: İmişli, Bakı) və ya konum göndərin."
      );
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
      const title = `${place.name}${place.country ? `, ${place.country}` : ""}`;
      const reply = await getWeather(place.latitude, place.longitude, title);
      await sendMessage(env.BOT_TOKEN, chatId, reply);
    } catch {
      await sendMessage(env.BOT_TOKEN, chatId, "Hava məlumatını alarkən xəta baş verdi.");
    }

    return new Response("OK", { status: 200 });
  },
};

async function getWeather(lat, lon, title) {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,relative_humidity_2m,apparent_temperature,wind_speed_10m&timezone=auto`;
  const res = await fetch(url);
  const data = await res.json();
  const cur = data.current;

  return [
    `📍 ${title}`,
    `🌡 Temperatur: ${cur.temperature_2m}°C (hiss olunan: ${cur.apparent_temperature}°C)`,
    `💧 Rütubət: ${cur.relative_humidity_2m}%`,
    `💨 Külək: ${cur.wind_speed_10m} km/saat`,
  ].join("\n");
}

async function sendMessage(token, chatId, text) {
  await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text,
    }),
  });
}
