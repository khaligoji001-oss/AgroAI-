// AgroAI backend: Express API + SMS webhook + scheduled jobs.
// Provider logic lives in services/smsService.js, weatherService.js, aiService.js.

require('dotenv').config();
require('node:dns').setDefaultResultOrder('ipv4first'); // avoid IPv6 timeouts on some networks

const express = require('express');
const { DatabaseSync } = require('node:sqlite');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const cron = require('node-cron');

const { sendSMS: sendRawSMS } = require('./services/smsService');
const { advise } = require('./services/aiService');
const { getWeather } = require('./services/weatherService');

const app = express();
app.use(express.json(), express.urlencoded({ extended: true }), express.static('public'));

// Lets the dashboard work from other ports/tools (e.g. Live Server). Lock
// Access-Control-Allow-Origin down to your real domain before deploying.
app.use((req, res, next) => {
  res.set({
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS'
  });
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

// --- Database (SQLite file, created automatically) --------------------------
const db = new DatabaseSync('agroai.db');
db.exec(`
CREATE TABLE IF NOT EXISTS admins(id INTEGER PRIMARY KEY, username TEXT UNIQUE, hash TEXT);
CREATE TABLE IF NOT EXISTS farmers(
  id INTEGER PRIMARY KEY, name TEXT, phone TEXT UNIQUE, crop TEXT, village TEXT,
  lat REAL, lng REAL, last_alert INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY, phone TEXT, direction TEXT, body TEXT, ts INTEGER);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT);
`);

// Upgrades for databases created by older versions (safe to run every start)
function addColumn(table, col, def) {
  try { db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`); } catch (e) { /* already exists */ }
}
addColumn('farmers', 'farm_size', 'REAL');
addColumn('farmers', 'farm_unit', "TEXT DEFAULT 'hectares'");
addColumn('messages', 'status', "TEXT DEFAULT 'sent'");

// Create the first admin from .env on first run only
if (!db.prepare('SELECT 1 FROM admins WHERE username=?').get(process.env.ADMIN_USER)) {
  db.prepare('INSERT INTO admins(username,hash) VALUES(?,?)')
    .run(process.env.ADMIN_USER, bcrypt.hashSync(process.env.ADMIN_PASS, 10));
}

// --- Settings (editable from the dashboard) ----------------------------------
const DEFAULTS = { daily_enabled: '1', daily_hour: '6', alerts_enabled: '1', alert_cooldown_hours: '12' };
const getSetting = k => {
  const r = db.prepare('SELECT value FROM settings WHERE key=?').get(k);
  return r ? r.value : DEFAULTS[k];
};
const allSettings = () => Object.fromEntries(Object.keys(DEFAULTS).map(k => [k, getSetting(k)]));

// --- Helpers -----------------------------------------------------------------
// "08031234567" and "+2348031234567" are the same Nigerian number
const normPhone = p => {
  let d = String(p).replace(/[^\d]/g, '');
  if (d.length === 11 && d.startsWith('0')) d = '234' + d.slice(1);
  return '+' + d;
};

const logMsg = (phone, direction, body, status = 'sent') =>
  db.prepare('INSERT INTO messages(phone,direction,body,ts,status) VALUES(?,?,?,?,?)')
    .run(phone, direction, body, Date.now(), status);

// Sends one SMS and records it in the log (as "sent" or "failed"). Returns true/false.
async function sendSMS(phone, text) {
  const message = String(text).slice(0, 320);
  const ok = await sendRawSMS(phone, message);
  logMsg(phone, 'out', message, ok ? 'sent' : 'failed');
  return ok;
}

// --- Auth ----------------------------------------------------------------------
app.post('/api/login', (req, res) => {
  const a = db.prepare('SELECT * FROM admins WHERE username=?').get(req.body.username);
  if (!a || !bcrypt.compareSync(req.body.password || '', a.hash)) return res.status(401).json({ error: 'Invalid credentials' });
  res.json({ token: jwt.sign({ id: a.id }, process.env.JWT_SECRET, { expiresIn: '12h' }) });
});

const auth = (req, res, next) => {
  try {
    const p = jwt.verify((req.headers.authorization || '').replace('Bearer ', ''), process.env.JWT_SECRET);
    req.adminId = p.id;
    next();
  } catch { res.status(401).json({ error: 'Unauthorized' }); }
};

// New admin signup, gated by ADMIN_INVITE_CODE with a per-IP lockout
const regFails = new Map();
app.post('/api/register', (req, res) => {
  const rec = regFails.get(req.ip);
  if (rec && rec.n >= 5 && Date.now() < rec.until)
    return res.status(429).json({ error: 'Too many attempts. Try again in 15 minutes.' });

  const { username, password, inviteCode } = req.body;
  if (!process.env.ADMIN_INVITE_CODE || inviteCode !== process.env.ADMIN_INVITE_CODE) {
    regFails.set(req.ip, { n: (rec && Date.now() < rec.until ? rec.n : 0) + 1, until: Date.now() + 15 * 60e3 });
    return res.status(403).json({ error: 'Invalid invite code' });
  }
  if (!/^[A-Za-z0-9_.-]{3,30}$/.test(username || ''))
    return res.status(400).json({ error: 'Username: 3-30 letters, numbers, . _ -' });
  if (!password || password.length < 8)
    return res.status(400).json({ error: 'Password must be at least 8 characters' });
  if (db.prepare('SELECT 1 FROM admins WHERE username=?').get(username))
    return res.status(409).json({ error: 'Username already taken' });

  db.prepare('INSERT INTO admins(username,hash) VALUES(?,?)').run(username, bcrypt.hashSync(password, 10));
  regFails.delete(req.ip);
  res.json({ ok: true });
});

// Change the logged-in admin's own password
app.post('/api/password', auth, (req, res) => {
  const { current, next } = req.body || {};
  const a = db.prepare('SELECT * FROM admins WHERE id=?').get(req.adminId);
  if (!a || !bcrypt.compareSync(current || '', a.hash)) return res.status(400).json({ error: 'Current password is incorrect' });
  if (!next || next.length < 8) return res.status(400).json({ error: 'New password must be at least 8 characters' });
  db.prepare('UPDATE admins SET hash=? WHERE id=?').run(bcrypt.hashSync(next, 10), a.id);
  res.json({ ok: true });
});

// --- Farmers ---------------------------------------------------------------------
app.get('/api/farmers', auth, (_, res) => res.json(db.prepare('SELECT * FROM farmers ORDER BY id DESC').all()));

app.post('/api/farmers', auth, async (req, res) => {
  const { name, phone, crop, village, lat, lng, farm_size, farm_unit } = req.body;
  if (!name || !phone || !crop || lat == null || lng == null) return res.status(400).json({ error: 'Missing fields' });
  const size = farm_size === '' || farm_size == null ? null : Number(farm_size);
  if (size !== null && !(size > 0)) return res.status(400).json({ error: 'Farm size must be a number greater than 0' });
  const unit = farm_unit === 'acres' ? 'acres' : 'hectares';
  try {
    const p = normPhone(phone);
    const r = db.prepare('INSERT INTO farmers(name,phone,crop,village,lat,lng,farm_size,farm_unit) VALUES(?,?,?,?,?,?,?,?)')
      .run(name, p, crop, village || '', +lat, +lng, size, unit);
    sendSMS(p, `Welcome to AgroAI, ${name}! You will get daily weather advice for your ${crop} farm. Text any question to this number.`);
    res.json({ id: r.lastInsertRowid });
  } catch (e) {
    res.status(400).json({ error: 'Phone already registered' });
  }
});

app.delete('/api/farmers/:id', auth, (req, res) => {
  db.prepare('DELETE FROM farmers WHERE id=?').run(req.params.id);
  wxCache.delete(Number(req.params.id));
  res.json({ ok: true });
});

// Generate + send today's AI advisory to one farmer right now
app.post('/api/farmers/:id/send', auth, async (req, res) => {
  const f = db.prepare('SELECT * FROM farmers WHERE id=?').get(req.params.id);
  if (!f) return res.sendStatus(404);
  try {
    const a = await advise(f, 'daily');
    const ok = await sendSMS(f.phone, a.text);
    res.json({ sent: a.text, delivered: ok });
  } catch (e) {
    console.error('send failed:', e.message);
    res.status(502).json({ error: 'Could not fetch weather or send SMS right now: ' + e.message });
  }
});

// --- Weather for the dashboard (cached 10 min per farmer to spare the API quota) ---
const wxCache = new Map();
async function weatherFor(f) {
  const c = wxCache.get(f.id);
  if (c && Date.now() - c.t < 10 * 60e3 && c.lat === f.lat && c.lng === f.lng) return c.data;
  const data = await getWeather(f.lat, f.lng);
  wxCache.set(f.id, { t: Date.now(), lat: f.lat, lng: f.lng, data });
  return data;
}

app.get('/api/weather', auth, async (req, res) => {
  const farmers = db.prepare('SELECT * FROM farmers ORDER BY id DESC').all();
  const out = await Promise.all(farmers.map(async f => {
    try { return { farmer: f, weather: await weatherFor(f) }; }
    catch (e) { return { farmer: f, error: e.message }; }
  }));
  res.json(out);
});

// --- Custom messages from the admin ---------------------------------------------------
app.post('/api/send', auth, async (req, res) => {
  const { farmer_id, text } = req.body || {};
  const msg = String(text || '').trim();
  if (!msg) return res.status(400).json({ error: 'Message is empty' });
  if (msg.length > 320) return res.status(400).json({ error: 'Message is too long (max 320 characters)' });

  const targets = farmer_id === 'all'
    ? db.prepare('SELECT * FROM farmers').all()
    : [db.prepare('SELECT * FROM farmers WHERE id=?').get(farmer_id)].filter(Boolean);
  if (!targets.length) return res.status(400).json({ error: 'No farmer to send to' });

  const results = [];
  for (const f of targets) results.push({ id: f.id, name: f.name, ok: await sendSMS(f.phone, msg) });
  res.json({ sent: results.filter(r => r.ok).length, failed: results.filter(r => !r.ok).length, results });
});

// --- Message log (with farmer name, direction, time, status) ---------------------------
app.get('/api/messages', auth, (req, res) => {
  const limit = Math.min(parseInt(req.query.limit) || 200, 1000);
  res.json(db.prepare(`
    SELECT m.id, m.phone, m.direction, m.body, m.ts, m.status, f.name AS farmer_name
    FROM messages m LEFT JOIN farmers f ON f.phone = m.phone
    ORDER BY m.id DESC LIMIT ?`).all(limit));
});

// --- Settings + connection status ---------------------------------------------------------
app.get('/api/settings', auth, (_, res) => res.json(allSettings()));

app.post('/api/settings', auth, (req, res) => {
  const b = req.body || {};
  const hour = parseInt(b.daily_hour);
  const cooldown = parseInt(b.alert_cooldown_hours);
  if (!(hour >= 0 && hour <= 23)) return res.status(400).json({ error: 'Daily advisory hour must be between 0 and 23' });
  if (!(cooldown >= 1 && cooldown <= 72)) return res.status(400).json({ error: 'Alert cooldown must be between 1 and 72 hours' });
  const up = db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
  up.run('daily_enabled', b.daily_enabled ? '1' : '0');
  up.run('daily_hour', String(hour));
  up.run('alerts_enabled', b.alerts_enabled ? '1' : '0');
  up.run('alert_cooldown_hours', String(cooldown));
  res.json(allSettings());
});

// Shows which services are configured (never exposes the keys themselves)
app.get('/api/status', auth, (_, res) => res.json({
  sms: !!(process.env.AT_USERNAME && process.env.AT_API_KEY),
  sandbox: process.env.AT_USERNAME === 'sandbox',
  weather: !!process.env.OPENWEATHER_KEY,
  ai: !!process.env.GEMINI_KEY,
  model: process.env.GEMINI_MODEL || 'gemini-2.0-flash',
  farmers: db.prepare('SELECT COUNT(*) AS n FROM farmers').get().n,
  messages: db.prepare('SELECT COUNT(*) AS n FROM messages').get().n
}));

// --- Two-way SMS webhook (Africa's Talking calls this on every incoming text) ---
app.post('/sms/incoming', (req, res) => {
  res.sendStatus(200);

  (async () => {
    const phone = normPhone(req.body.from);
    const text = (req.body.text || '').trim();
    logMsg(phone, 'in', text, 'received');

    const f = db.prepare('SELECT * FROM farmers WHERE phone=?').get(phone);
    if (!f) return sendSMS(phone, 'You are not registered with AgroAI. Please contact your extension officer to register.');

    const a = /^(weather|today|forecast)$/i.test(text)
      ? await advise(f, 'daily')
      : await advise(f, 'question', text);

    sendSMS(phone, a.text);
  })().catch(e => console.error('incoming error', e));
});

// --- Scheduled jobs --------------------------------------------------------------
const each = async fn => {
  for (const f of db.prepare('SELECT * FROM farmers').all()) {
    try { await fn(f); } catch (e) { console.error('job error', f.phone, e.message); }
  }
};

const lagosHour = () => parseInt(
  new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', hour: '2-digit', hourCycle: 'h23' }).format(new Date()), 10);

// Runs at the top of every hour; sends the daily advisory only at the hour chosen in Settings
cron.schedule('0 * * * *', () => {
  if (getSetting('daily_enabled') !== '1') return;
  if (lagosHour() !== parseInt(getSetting('daily_hour'))) return;
  each(async f => sendSMS(f.phone, (await advise(f, 'daily')).text));
}, { timezone: 'Africa/Lagos' });

// Critical-weather scan every 3h, honouring the on/off switch and cooldown from Settings
cron.schedule('0 */3 * * *', () => {
  if (getSetting('alerts_enabled') !== '1') return;
  const cooldownMs = parseInt(getSetting('alert_cooldown_hours')) * 3600e3;
  each(async f => {
    if (Date.now() - f.last_alert < cooldownMs) return;
    const a = await advise(f, 'alert');
    if (!a.critical.length) return;
    await sendSMS(f.phone, 'ALERT: ' + a.text);
    db.prepare('UPDATE farmers SET last_alert=? WHERE id=?').run(Date.now(), f.id);
  });
});

// Last-resort guard so one bad request can't crash the whole server
process.on('unhandledRejection', e => console.error('Unhandled rejection:', e));

app.listen(process.env.PORT || 3000, () => console.log('AgroAI running on port', process.env.PORT || 3000));