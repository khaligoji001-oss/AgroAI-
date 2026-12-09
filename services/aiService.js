// Gemini: the only source of farm advice. No rule-based fallback -
// if it fails, advise() returns an apology and logs the real reason.

const { getWeather } = require('./weatherService');

async function gemini(prompt) {
  const key = process.env.GEMINI_KEY;
  const model = process.env.GEMINI_MODEL || 'gemini-3.8-flash';

  if (!key) {
    console.error('Gemini call skipped: GEMINI_KEY is missing from .env');
    return null;
  }

  // Newer Google AI Studio keys (format "AQ....") must be sent via the
  // x-goog-api-key header, not the old ?key= query parameter.
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

  const body = JSON.stringify({
    systemInstruction: { parts: [{ text:
      'You are AgroAI, an agricultural extension advisor for smallholder farmers in Africa. ' +
      'Reply as a plain-text SMS of at most 300 characters. No markdown, no emojis, simple words, ' +
      'give specific actions (planting, irrigation, spraying, harvesting, protecting crops) based on the weather and crop.' }] },
    contents: [{ role: 'user', parts: [{ text: prompt }] }]
  });

  // Retry a couple of times on 503 (temporary "model overloaded") before
  // giving up - these are usually brief and clear within a few seconds.
  for (let attempt = 1; attempt <= 3; attempt++) {
    let r, j;
    try {
      r = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body
      });
      j = await r.json();
    } catch (e) {
      console.error('Gemini network error:', e.message);
      return null;
    }

    const text = j.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    if (text) return text;

    const retryable = r.status === 503 || r.status === 429;
    console.error(`Gemini returned no text (attempt ${attempt}/3). HTTP status:`, r.status, 'Response:', JSON.stringify(j));
    if (!retryable || attempt === 3) return null;
    await new Promise(res => setTimeout(res, 2000 * attempt)); // 2s, then 4s
  }
  return null;
}

// mode: 'daily' | 'alert' | 'question'
async function advise(farmer, mode, question = '') {
  const w = await getWeather(farmer.lat, farmer.lng);
  if (mode === 'alert' && !w.critical.length) return { text: '', critical: [] };

  const ctx = `Farmer: ${farmer.name}. Crop: ${farmer.crop}. Location: ${farmer.village} (${farmer.lat},${farmer.lng}). Farm size: ${farmer.farm_size ? farmer.farm_size + ' ' + (farmer.farm_unit || 'hectares') : 'not stated'}.\nWeather: ${w.summary}`;

  // Only the once-a-day advisory greets the farmer by name - saves SMS
  // characters on every follow-up question/alert and avoids repeating
  // "Hello <name>" on every single reply throughout the day.
  const task = mode === 'alert'
    ? `URGENT ALERT: ${w.critical.join(', ')} expected within 24h. Warn the farmer and say what to do now. Do not use a greeting or the farmer's name - go straight to the warning.`
    : mode === 'question' ? `The farmer asks: "${question}". Answer using the weather and their crop. Do not use a greeting or the farmer's name - go straight to the answer.`
    : "Give today's weather summary and the most important farm action for this crop. This is the first message of the day, so start with a short greeting using the farmer's name.";

  const text = await gemini(`${ctx}\n${task}`);

  return {
    text: text || 'Sorry, AgroAI could not generate advice right now. Please try again shortly.',
    critical: w.critical
  };
}

module.exports = { gemini, advise };