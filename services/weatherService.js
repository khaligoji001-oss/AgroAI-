// OpenWeather: current conditions + next-24h forecast for one location.

async function getWeather(lat, lng) {
  const k = process.env.OPENWEATHER_KEY;
  const q = `lat=${lat}&lon=${lng}&units=metric&appid=${k}`;

  const [now, fc] = await Promise.all([
    fetch(`https://api.openweathermap.org/data/2.5/weather?${q}`).then(r => r.json()),
    fetch(`https://api.openweathermap.org/data/2.5/forecast?${q}&cnt=8`).then(r => r.json())
  ]);

  if (String(now.cod) !== '200') throw new Error('OpenWeather: ' + (now.message || now.cod));
  if (String(fc.cod) !== '200') throw new Error('OpenWeather forecast: ' + (fc.message || fc.cod));

  const list = fc.list || [];
  const rain24 = list.reduce((s, i) => s + (i.rain?.['3h'] || 0), 0);
  const tMax = Math.max(...list.map(i => i.main.temp_max));
  const tMin = Math.min(...list.map(i => i.main.temp_min));
  const pop = Math.max(...list.map(i => i.pop || 0));

  // Conditions worth an urgent alert SMS
  const critical = [];
  if (list.some(i => (i.rain?.['3h'] || 0) >= 25)) critical.push('heavy rainfall / flood risk');
  if (list.some(i => i.wind.speed >= 14)) critical.push('strong winds');
  if (list.some(i => i.weather[0].id >= 200 && i.weather[0].id < 300)) critical.push('thunderstorm');
  if (tMax >= 38) critical.push('extreme heat');
  if (tMin <= 8) critical.push('cold snap');

  const summary =
    `Now: ${now.main?.temp}C, humidity ${now.main?.humidity}%, ${now.weather?.[0]?.description}, wind ${now.wind?.speed}m/s. ` +
    `Next 24h: rain ${rain24.toFixed(1)}mm, rain chance ${Math.round(pop * 100)}%, temp ${tMin.toFixed(0)}-${tMax.toFixed(0)}C.`;

  return {
    summary, critical,
    temp: now.main?.temp, humidity: now.main?.humidity,
    feelsLike: now.main?.feels_like,
    condition: now.weather?.[0]?.description || '',
    weatherId: now.weather?.[0]?.id,
    wind: now.wind?.speed,
    isDay: !!(now.sys && now.dt >= now.sys.sunrise && now.dt < now.sys.sunset),
    city: now.name || '',
    rain24, rainChancePct: Math.round(pop * 100), tMin, tMax,
    hourly: list.map(i => ({ t: i.dt * 1000, temp: i.main.temp, pop: i.pop || 0, rain: i.rain?.['3h'] || 0 }))
  };
}

module.exports = { getWeather };