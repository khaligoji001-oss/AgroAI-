// Run from the agroai folder (the one containing .env):  node test-ai.js
require('dotenv').config();
require('node:dns').setDefaultResultOrder('ipv4first');

const key = process.env.GEMINI_KEY;
const model = process.env.GEMINI_MODEL || 'gemini-2.0-flash';
const owKey = process.env.OPENWEATHER_KEY;

const why = e => (e.cause && (e.cause.code || e.cause.message)) || e.message;

async function testGemini() {
  console.log('\n--- GEMINI ---');
  console.log('Model in use :', model);
  console.log('Key loaded   :', key ? 'yes (length ' + key.length + ')' : 'NO - GEMINI_KEY is missing from .env');
  if (!key) return;
  try {
    const r = await fetch(
      'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent?key=' + key,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contents: [{ parts: [{ text: 'Give one short tip for growing maize.' }] }] })
      });
    const body = await r.text();
    console.log('HTTP status  :', r.status);
    console.log('Response     :', body.slice(0, 600));
  } catch (e) {
    console.log('FAILED       :', e.message, '| cause:', why(e));
  }
}

async function testWeather() {
  console.log('\n--- OPENWEATHER ---');
  console.log('Key loaded   :', owKey ? 'yes (length ' + owKey.length + ')' : 'NO - OPENWEATHER_KEY is missing from .env');
  if (!owKey) return;
  try {
    const r = await fetch('https://api.openweathermap.org/data/2.5/weather?lat=11.85&lon=13.15&units=metric&appid=' + owKey);
    const body = await r.text();
    console.log('HTTP status  :', r.status);
    console.log('Response     :', body.slice(0, 300));
  } catch (e) {
    console.log('FAILED       :', e.message, '| cause:', why(e));
  }
}

(async () => {
  console.log('Node', process.version, '| folder:', process.cwd());
  await testGemini();
  await testWeather();
  console.log('\nDone.');
})();