// ============================================================================
// AgroAI dashboard: one page, seven "pages" switched by the sidebar (#/name)
// ============================================================================

// Backend URL: same origin when served by Express (port 3000), otherwise the local Node server
const API = location.port === '3000' ? '' : 'http://localhost:3000';

const token = localStorage.getItem('agro_token');
if (!token) location.href = 'login.html';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cap = s => s ? s.charAt(0).toUpperCase() + s.slice(1) : '';
const logout = () => { localStorage.removeItem('agro_token'); location.href = 'login.html'; };

// ---------- API helper: always returns data or { error } and never throws ----------
async function api(path, opt = {}) {
  let res;
  try {
    res = await fetch(API + path, {
      ...opt,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, ...(opt.headers || {}) }
    });
  } catch (e) {
    return { error: 'Cannot reach the server. Is "npm start" running?' };
  }
  if (res.status === 401) { logout(); return { error: 'Session expired, please log in again.' }; }
  let body;
  try { body = await res.json(); } catch (e) { return { error: 'Unexpected response from the server (status ' + res.status + ').' }; }
  if (!res.ok && !body.error) body.error = 'Request failed (status ' + res.status + ').';
  return body;
}
const post = (path, data) => api(path, { method: 'POST', body: JSON.stringify(data || {}) });

function toast(msg, type) {
  const t = document.createElement('div');
  t.className = 'toast' + (type === 'err' ? ' err' : '');
  t.textContent = msg;
  $('toasts').appendChild(t);
  setTimeout(() => t.remove(), 4200);
}
function setHint(el, msg, kind) { el.textContent = msg || ''; el.className = 'hint' + (kind ? ' ' + kind : ''); }

// ---------- formatting ----------
function fmtDate(ts) {
  const d = new Date(ts);
  return d.toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' });
}
function fmtClock(ts) {
  return new Date(ts).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}
function ago(ts) {
  const s = Math.floor((Date.now() - ts) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return Math.floor(s / 60) + ' min ago';
  if (s < 86400) return Math.floor(s / 3600) + ' h ago';
  return Math.floor(s / 86400) + ' d ago';
}
const sizeText = f => f.farm_size ? (+f.farm_size) + ' ' + (f.farm_unit || 'hectares') : '—';

// ---------- shared state ----------
const state = { farmers: [], wx: [], wxAt: 0, messages: [] };
const timers = {};

async function loadFarmers() {
  const r = await api('/api/farmers');
  state.farmers = Array.isArray(r) ? r : [];
  if (!Array.isArray(r)) toast(r.error, 'err');
  return state.farmers;
}

// ============================================================================
// ROUTER
// ============================================================================
const pages = {
  dashboard: { title: 'Weather Dashboard', init: initDashboard },
  register:  { title: 'Register Farmer',   init: initRegister },
  map:       { title: 'Farm Map',          init: initMap },
  send:      { title: 'Send Message',      init: initSend },
  log:       { title: 'SMS Log',           init: initLog },
  settings:  { title: 'Settings',          init: initSettings },
  about:     { title: 'About & How to Use', init: null }
};

function route() {
  const raw = location.hash.replace(/^#\/?/, '');
  const name = raw.split('?')[0];
  const key = pages[name] ? name : 'dashboard';

  Object.keys(timers).forEach(k => { clearInterval(timers[k]); delete timers[k]; });

  document.querySelectorAll('.page').forEach(s => s.classList.toggle('active', s.id === 'page-' + key));
  document.querySelectorAll('#nav a').forEach(a => a.classList.toggle('active', a.dataset.page === key));
  $('pageTitle').textContent = pages[key].title;
  document.title = 'AgroAI · ' + pages[key].title;
  closeMenu();
  window.scrollTo(0, 0);
  if (pages[key].init) pages[key].init();
}

function closeMenu() { $('sidebar').classList.remove('open'); $('scrim').classList.remove('show'); }
$('menuBtn').addEventListener('click', () => { $('sidebar').classList.toggle('open'); $('scrim').classList.toggle('show'); });
$('scrim').addEventListener('click', closeMenu);
$('logoutBtn').addEventListener('click', logout);
window.addEventListener('hashchange', route);

// live clock in the top bar
function tick() {
  const n = Date.now();
  $('clockTime').textContent = new Date(n).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  $('clockDate').textContent = new Date(n).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
}
tick(); setInterval(tick, 15000);

// ============================================================================
// 1. WEATHER DASHBOARD
// ============================================================================
function wxKind(w) {
  const id = w.weatherId;
  if (id >= 200 && id < 300) return 'storm';
  if (id >= 300 && id < 600) return 'rain';
  if (id >= 700 && id < 800) return 'mist';
  if (id === 800) return w.isDay ? 'clear' : 'night';
  return 'cloud';
}
const WX_ICON = { storm: '⛈️', rain: '🌧️', cloud: '☁️', clear: '☀️', night: '🌙', mist: '🌫️' };

function scene(kind) {
  const rnd = (a, b) => a + Math.random() * (b - a);
  const drops = n => Array.from({ length: n }, () =>
    `<i class="drop" style="left:${rnd(0, 100).toFixed(1)}%;animation-duration:${rnd(.7, 1.3).toFixed(2)}s;animation-delay:${rnd(0, 2).toFixed(2)}s"></i>`).join('');
  const stars = n => Array.from({ length: n }, () =>
    `<i class="star" style="left:${rnd(2, 96).toFixed(1)}%;top:${rnd(3, 70).toFixed(1)}%;animation-delay:${rnd(0, 3).toFixed(2)}s"></i>`).join('');

  let h = `<div class="scene ${kind}">`;
  if (kind === 'clear') h += '<div class="sun"></div><div class="rays"></div>';
  if (kind === 'night') h += '<div class="moon"></div>' + stars(16);
  if (kind === 'cloud' || kind === 'mist') h += '<div class="cloud c1"></div><div class="cloud c2"></div><div class="cloud c3"></div>';
  if (kind === 'rain' || kind === 'storm') h += '<div class="cloud c1 dark"></div><div class="cloud c2 dark"></div>' + drops(kind === 'storm' ? 26 : 18);
  if (kind === 'storm') h += '<div class="flash"></div>';
  return h + '</div>';
}

function hourLabel(t) { const h = new Date(t).getHours(); return (h % 12 || 12) + (h < 12 ? 'a' : 'p'); }

function chart(hourly) {
  if (!hourly || hourly.length < 2) return '';
  const W = 250, H = 70, pad = 14;
  const temps = hourly.map(x => x.temp);
  const min = Math.min(...temps), max = Math.max(...temps), rng = Math.max(max - min, 1);
  const step = (W - pad * 2) / (hourly.length - 1);
  const topY = 8, botY = H - 16;
  const pts = hourly.map((x, i) => [pad + i * step, topY + (botY - topY) * (1 - (x.temp - min) / rng)]);
  const bars = hourly.map((x, i) => {
    const bh = Math.max(1, (botY - 2) * x.pop);
    return `<rect class="pbar" x="${(pad + i * step - 9).toFixed(1)}" y="${(botY - bh + 2).toFixed(1)}" width="18" height="${bh.toFixed(1)}" rx="3"/>`;
  }).join('');
  const labels = hourly.map((x, i) => `<text x="${(pad + i * step).toFixed(1)}" y="${H - 3}" text-anchor="middle">${hourLabel(x.t)}</text>`).join('');
  const dots = pts.map(p => `<circle class="tdot" cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="2.6"/>`).join('');
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${bars}<polyline class="tline" points="${pts.map(p => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ')}"/>${dots}${labels}</svg>
          <div class="chart-legend"><span>🟡 Temperature</span><span>🔵 Rain chance</span></div>`;
}

function wxCard(item, i) {
  const f = item.farmer;
  if (item.error) {
    return `<div class="glass wx-card" style="animation-delay:${i * 70}ms">
      <div class="wx-top"><div><div class="wx-name">${esc(f.name)}</div><div class="wx-sub">${esc(f.crop)} · ${esc(f.village || '—')}</div></div><div class="wx-ico">⚠️</div></div>
      <div class="wx-err">Weather is unavailable for this farm right now.<br><span class="small muted">${esc(item.error)}</span></div></div>`;
  }
  const w = item.weather;
  const kind = wxKind(w);
  const warn = (w.critical || []).length ? `<div class="wx-warn">⚠️ Warning: ${esc(w.critical.join(', '))}</div>` : '';
  return `<div class="glass wx-card" style="animation-delay:${i * 70}ms">
    ${scene(kind)}
    <div class="wx-top">
      <div><div class="wx-name">${esc(f.name)}</div><div class="wx-sub">${esc(f.crop)} · ${esc(f.village || w.city || '—')} · ${esc(sizeText(f))}</div></div>
      <div class="wx-ico">${WX_ICON[kind]}</div>
    </div>
    <div class="wx-temp">${Math.round(w.temp)}<sup>°C</sup></div>
    <div class="wx-cond">${esc(w.condition)}${w.feelsLike != null ? ' · feels like ' + Math.round(w.feelsLike) + '°' : ''}</div>
    ${warn}
    <div class="wx-meta">
      <div><span>💧 Humidity</span><b>${Math.round(w.humidity)}%</b></div>
      <div><span>💨 Wind</span><b>${(+w.wind).toFixed(1)} m/s</b></div>
      <div><span>☔ Rain chance</span><b>${w.rainChancePct}%</b></div>
      <div><span>🌧 Rain 24h</span><b>${(+w.rain24).toFixed(1)} mm</b></div>
    </div>
    <div class="wx-actions"><a class="btn ghost mini" href="#/send?farmer=${f.id}">✉️ Message</a></div>
  </div>`;
}

function renderWeather() {
  const ok = state.wx.filter(x => x.weather);
  const temps = ok.map(x => x.weather.temp);
  const avg = temps.length ? Math.round(temps.reduce((a, b) => a + b, 0) / temps.length) + '°C' : '—';
  const rainy = ok.filter(x => x.weather.rainChancePct >= 60).length;
  const warned = ok.filter(x => (x.weather.critical || []).length);

  $('wxStats').innerHTML = `
    <div class="glass stat"><b>${state.wx.length}</b><span>Farms monitored</span></div>
    <div class="glass stat"><b>${avg}</b><span>Average temperature</span></div>
    <div class="glass stat"><b>${rainy}</b><span>Farms with rain likely</span></div>
    <div class="glass stat"><b>${warned.length}</b><span>Active weather warnings</span></div>`;

  $('wxAlerts').innerHTML = warned.map(x =>
    `<div class="alert-banner">⚠️ <div><b>${esc(x.farmer.name)}</b> (${esc(x.farmer.village || x.farmer.crop)}): ${esc(x.weather.critical.join(', '))} expected in the next 24 hours.</div></div>`).join('');

  $('wxGrid').innerHTML = state.wx.map(wxCard).join('');
}

async function loadWeather() {
  $('wxRefresh').disabled = true;
  if (!state.wx.length) $('wxGrid').innerHTML = '<div class="glass wx-card skeleton"></div>'.repeat(3);
  const r = await api('/api/weather');
  $('wxRefresh').disabled = false;
  if (!Array.isArray(r)) {
    $('wxGrid').innerHTML = `<div class="glass panel empty">${esc(r.error)}</div>`;
    $('wxStats').innerHTML = ''; $('wxAlerts').innerHTML = '';
    return;
  }
  state.wx = r;
  state.wxAt = Date.now();
  $('wxUpdated').textContent = 'Updated ' + fmtClock(state.wxAt);
  if (!r.length) {
    $('wxStats').innerHTML = ''; $('wxAlerts').innerHTML = '';
    $('wxGrid').innerHTML = `<div class="glass panel empty" style="grid-column:1/-1">No farmers registered yet.<br><br><a class="btn" href="#/register">Register your first farmer</a></div>`;
    return;
  }
  renderWeather();
}

function initDashboard() {
  loadWeather();
  timers.wx = setInterval(loadWeather, 10 * 60 * 1000);
}
$('wxRefresh').addEventListener('click', loadWeather);

// ============================================================================
// 2. REGISTER FARMER
// ============================================================================
let regMap = null, regPin = null;

function makeMap(el) {
  const m = L.map(el).setView([9.07, 7.4], 6); // centred on Nigeria
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '&copy; OpenStreetMap contributors', maxZoom: 19 }).addTo(m);
  return m;
}

function setPin(lat, lng, zoom) {
  $('fLat').value = (+lat).toFixed(5);
  $('fLng').value = (+lng).toFixed(5);
  if (regPin) regMap.removeLayer(regPin);
  regPin = L.circleMarker([lat, lng], { radius: 9, color: '#ffd166', fillColor: '#ffd166', fillOpacity: .6 }).addTo(regMap);
  if (zoom) regMap.setView([lat, lng], zoom);
}

async function initRegister() {
  if (!regMap) {
    regMap = makeMap('regMap');
    regMap.on('click', e => setPin(e.latlng.lat, e.latlng.lng));
  }
  setTimeout(() => regMap.invalidateSize(), 80);
  await loadFarmers();
  renderFarmerTable();
}

function renderFarmerTable() {
  $('farmerCount').textContent = state.farmers.length;
  $('farmersBody').innerHTML = state.farmers.length ? state.farmers.map(f => `
    <tr>
      <td><b>${esc(f.name)}</b></td>
      <td>${esc(f.phone)}</td>
      <td>${esc(f.crop)}</td>
      <td>${esc(sizeText(f))}</td>
      <td>${esc(f.village || '—')}</td>
      <td style="white-space:nowrap">
        <a class="btn ghost mini" href="#/send?farmer=${f.id}">✉️</a>
        <button class="btn danger mini" data-del="${f.id}">Remove</button>
      </td>
    </tr>`).join('') : '<tr><td colspan="6" class="empty">No farmers registered yet.</td></tr>';
}

$('farmersBody').addEventListener('click', async e => {
  const id = e.target.dataset.del;
  if (!id) return;
  const f = state.farmers.find(x => String(x.id) === id);
  if (!confirm('Remove ' + (f ? f.name : 'this farmer') + '?')) return;
  const r = await api('/api/farmers/' + id, { method: 'DELETE' });
  if (r.error) return toast(r.error, 'err');
  toast('Farmer removed');
  state.wx = [];
  await loadFarmers();
  renderFarmerTable();
});

$('useLocBtn').addEventListener('click', () => {
  if (!navigator.geolocation) return toast('This browser cannot share its location.', 'err');
  navigator.geolocation.getCurrentPosition(
    p => setPin(p.coords.latitude, p.coords.longitude, 15),
    () => toast('Could not get your location. Check browser permissions.', 'err'));
});

$('regBtn').addEventListener('click', async () => {
  const body = {
    name: $('fName').value.trim(),
    phone: $('fPhone').value.trim(),
    crop: $('fCrop').value,
    village: $('fVillage').value.trim(),
    farm_size: $('fSize').value,
    farm_unit: $('fUnit').value,
    lat: $('fLat').value,
    lng: $('fLng').value
  };
  const msg = $('regMsg');
  if (!body.name || !body.phone || !body.crop) return setHint(msg, 'Please fill in name, phone number and crop.', 'warn');
  if (!(parseFloat(body.farm_size) > 0)) return setHint(msg, 'Please enter the farm size (a number greater than 0).', 'warn');
  if (!body.lat || !body.lng) return setHint(msg, 'Click the farm\'s location on the map first.', 'warn');

  $('regBtn').disabled = true;
  setHint(msg, 'Registering…');
  const r = await post('/api/farmers', body);
  $('regBtn').disabled = false;
  if (r.error) return setHint(msg, r.error, 'err');

  setHint(msg, 'Farmer registered. A welcome SMS was sent.', 'ok');
  showReceipt(r.id, body);
  ['fName', 'fPhone', 'fVillage', 'fSize', 'fLat', 'fLng'].forEach(id => { $(id).value = ''; });
  $('fCrop').value = '';
  if (regPin) { regMap.removeLayer(regPin); regPin = null; }
  state.wx = [];
  await loadFarmers();
  renderFarmerTable();
});

// ---------- receipt guard: keeps the receipt open until the Close button is pressed ----------
let receiptOpen = false;
(function guardReceipt() {
  const overlay = $('receiptOverlay');
  new MutationObserver(() => {
    if (receiptOpen && overlay.hidden) {
      console.trace('[AgroAI] Something hid the receipt. Re-opening it.');
      overlay.hidden = false;
    }
    if (receiptOpen && getComputedStyle(overlay).display === 'none') {
      console.warn('[AgroAI] The receipt is hidden by CSS (display:none). Check the #receiptOverlay rules in your stylesheet.');
    }
  }).observe(overlay, { attributes: true, attributeFilter: ['hidden', 'style', 'class'] });
})();

function showReceipt(id, f) {
  $('rId').textContent = '#' + String(id).padStart(5, '0');
  $('rDate').textContent = new Date().toLocaleString();
  $('rName').textContent = f.name;
  $('rPhone').textContent = f.phone;
  $('rCrop').textContent = f.crop;
  $('rSize').textContent = (+f.farm_size) + ' ' + f.farm_unit;
  $('rVillage').textContent = f.village || '-';
  $('rCoords').textContent = (+f.lat).toFixed(5) + ', ' + (+f.lng).toFixed(5);
  receiptOpen = true;
  $('receiptOverlay').hidden = false;
  // keep the receipt so it survives an accidental page reload (cleared when Close is pressed)
  try { sessionStorage.setItem('agro_receipt', JSON.stringify({ id, f })); } catch (e) {}
}
$('printReceiptBtn').addEventListener('click', () => window.print());
$('closeReceiptBtn').addEventListener('click', () => {
  receiptOpen = false;
  $('receiptOverlay').hidden = true;
  try { sessionStorage.removeItem('agro_receipt'); } catch (e) {}
});

// ============================================================================
// 3. FARM MAP
// ============================================================================
let farmMap = null, farmLayer = null, farmMarkers = {};

async function initMap() {
  if (!farmMap) {
    farmMap = makeMap('farmMap');
    farmLayer = L.layerGroup().addTo(farmMap);
  }
  setTimeout(() => farmMap.invalidateSize(), 80);
  await loadFarmers();

  farmLayer.clearLayers();
  farmMarkers = {};
  const list = $('farmList');

  if (!state.farmers.length) {
    list.innerHTML = '<div class="empty">No farms yet.<br><br><a class="btn" href="#/register">Register a farmer</a></div>';
    return;
  }

  const wxById = {};
  state.wx.forEach(x => { if (x.weather) wxById[x.farmer.id] = x.weather; });

  state.farmers.forEach(f => {
    const w = wxById[f.id];
    const icon = L.divIcon({ className: 'farm-pin', html: '<span>🌱</span>', iconSize: [34, 34], iconAnchor: [17, 17], popupAnchor: [0, -18] });
    const m = L.marker([f.lat, f.lng], { icon }).addTo(farmLayer).bindPopup(
      `<b>${esc(f.name)}</b><br>${esc(f.crop)} · ${esc(sizeText(f))}<br>${esc(f.village || '—')}<br>${esc(f.phone)}` +
      (w ? `<br>🌡 ${Math.round(w.temp)}°C, ${esc(w.condition)}` : '') +
      `<br><small>${(+f.lat).toFixed(4)}, ${(+f.lng).toFixed(4)}</small>`);
    farmMarkers[f.id] = m;
  });

  list.innerHTML = state.farmers.map(f => `
    <div class="farm-item" data-id="${f.id}">
      <b>${esc(f.name)}</b>
      <span>${esc(f.crop)} · ${esc(sizeText(f))}<br>${esc(f.village || '—')}</span>
    </div>`).join('');

  const pts = state.farmers.map(f => [f.lat, f.lng]);
  if (pts.length === 1) farmMap.setView(pts[0], 13); else farmMap.fitBounds(pts, { padding: [50, 50], maxZoom: 13 });
}

$('farmList').addEventListener('click', e => {
  const item = e.target.closest('.farm-item');
  if (!item) return;
  document.querySelectorAll('.farm-item').forEach(x => x.classList.toggle('active', x === item));
  const m = farmMarkers[item.dataset.id];
  if (m) { farmMap.flyTo(m.getLatLng(), 15, { duration: .9 }); setTimeout(() => m.openPopup(), 950); }
});

// ============================================================================
// 4. SEND MESSAGE
// ============================================================================
const TEMPLATES = [
  'Heavy rain is expected soon. Please delay fertiliser and pesticide spraying until it passes.',
  'Dry weather ahead. Water your crops early in the morning or in the evening.',
  'Strong winds are forecast. Secure young plants and loose farm equipment.',
  'Good weather for harvesting in the next two days. Harvest and dry your crop before the rain returns.',
  'Reminder: the extension officer will visit your village this week. Please be available.'
];

async function initSend() {
  await loadFarmers();
  const sel = $('sendTo');
  const wanted = (location.hash.split('?')[1] || '').match(/farmer=(\d+)/);
  sel.innerHTML = '<option value="all">📢 All registered farmers (' + state.farmers.length + ')</option>' +
    state.farmers.map(f => `<option value="${f.id}">${esc(f.name)} · ${esc(f.crop)} · ${esc(f.phone)}</option>`).join('');
  if (wanted) sel.value = wanted[1];
  updateSendUi();

  $('tplChips').innerHTML = TEMPLATES.map((t, i) => `<button type="button" class="chip" data-tpl="${i}">${esc(t.length > 48 ? t.slice(0, 46) + '…' : t)}</button>`).join('');
  loadRecentSent();
}

function updateSendUi() {
  const n = $('sendText').value.length;
  $('sendCount').textContent = n + ' / 320';
  $('sendParts').textContent = n === 0 ? '0 SMS' : Math.ceil(n / 160) + (n > 160 ? ' SMS parts' : ' SMS');
  $('aiSendBtn').disabled = $('sendTo').value === 'all';
}
$('sendText').addEventListener('input', updateSendUi);
$('sendTo').addEventListener('change', updateSendUi);
$('tplChips').addEventListener('click', e => {
  const i = e.target.dataset.tpl;
  if (i === undefined) return;
  $('sendText').value = TEMPLATES[i];
  updateSendUi();
  $('sendText').focus();
});

$('sendBtn').addEventListener('click', async () => {
  const to = $('sendTo').value, text = $('sendText').value.trim();
  const out = $('sendResult');
  if (!state.farmers.length) return setHint(out, 'Register a farmer first.', 'warn');
  if (!text) return setHint(out, 'Type a message first.', 'warn');
  if (to === 'all' && !confirm('Send this message to ALL ' + state.farmers.length + ' farmers?')) return;

  $('sendBtn').disabled = true;
  setHint(out, 'Sending…');
  const r = await post('/api/send', { farmer_id: to === 'all' ? 'all' : Number(to), text });
  $('sendBtn').disabled = false;
  if (r.error) return setHint(out, r.error, 'err');

  if (r.failed === 0) {
    setHint(out, `Sent to ${r.sent} farmer${r.sent === 1 ? '' : 's'}.`, 'ok');
    toast('Message sent');
    $('sendText').value = ''; updateSendUi();
  } else {
    const names = r.results.filter(x => !x.ok).map(x => x.name).join(', ');
    setHint(out, `Sent to ${r.sent}, failed for ${r.failed} (${names}). See the SMS Log for details.`, 'err');
  }
  loadRecentSent();
});

$('aiSendBtn').addEventListener('click', async () => {
  const to = $('sendTo').value;
  const out = $('sendResult');
  if (to === 'all') return;
  $('aiSendBtn').disabled = true;
  setHint(out, 'Generating today\'s advisory with AI…');
  const r = await post('/api/farmers/' + to + '/send');
  updateSendUi();
  if (r.error) return setHint(out, r.error, 'err');
  setHint(out, (r.delivered ? 'Sent: ' : 'Generated but delivery failed: ') + r.sent, r.delivered ? 'ok' : 'err');
  loadRecentSent();
});

async function loadRecentSent() {
  const r = await api('/api/messages?limit=300');
  const box = $('recentSent');
  if (!Array.isArray(r)) return (box.innerHTML = `<div class="empty">${esc(r.error)}</div>`);
  const sent = r.filter(m => m.direction === 'out').slice(0, 12);
  box.innerHTML = sent.length ? sent.map(m => `
    <div class="recent-item">
      <div class="who"><span>${esc(m.farmer_name || m.phone)}</span><span class="when">${fmtDate(m.ts)} · ${fmtClock(m.ts)}</span></div>
      <p>${esc(m.body)}</p>
      ${m.status === 'failed' ? '<span class="badge fail">Not delivered</span>' : ''}
    </div>`).join('') : '<div class="empty">Nothing sent yet.</div>';
}

// ============================================================================
// 5. SMS LOG
// ============================================================================
async function loadLog() {
  const r = await api('/api/messages?limit=500');
  if (!Array.isArray(r)) { $('logBody').innerHTML = `<tr><td colspan="5" class="empty">${esc(r.error)}</td></tr>`; return; }
  state.messages = r;
  renderLog();
}

function renderLog() {
  const dir = $('logDir').value, q = $('logSearch').value.trim().toLowerCase();
  const rows = state.messages.filter(m =>
    (dir === 'all' || m.direction === dir) &&
    (!q || (m.body + ' ' + m.phone + ' ' + (m.farmer_name || '')).toLowerCase().includes(q)));

  $('logCount').textContent = rows.length;
  $('logBody').innerHTML = rows.length ? rows.map(m => {
    const incoming = m.direction === 'in';
    return `<tr>
      <td class="time">${fmtDate(m.ts)}<small>${fmtClock(m.ts)} · ${ago(m.ts)}</small></td>
      <td><span class="badge ${incoming ? 'in' : 'out'}">${incoming ? '⬅ Received' : '➡ Sent'}</span></td>
      <td><b>${esc(m.farmer_name || 'Unknown')}</b><br><span class="muted small">${esc(m.phone)}</span></td>
      <td class="msg">${esc(m.body)}</td>
      <td>${m.status === 'failed' ? '<span class="badge fail">Failed</span>' : incoming ? '<span class="badge ok">Received</span>' : '<span class="badge ok">Delivered</span>'}</td>
    </tr>`;
  }).join('') : '<tr><td colspan="5" class="empty">No messages match.</td></tr>';
}

function initLog() {
  loadLog();
  timers.log = setInterval(loadLog, 15000);
}
$('logRefresh').addEventListener('click', loadLog);
$('logDir').addEventListener('change', renderLog);
$('logSearch').addEventListener('input', renderLog);

// ============================================================================
// 6. SETTINGS
// ============================================================================
$('setHour').innerHTML = Array.from({ length: 24 }, (_, h) => {
  const ampm = (h % 12 || 12) + ':00 ' + (h < 12 ? 'AM' : 'PM');
  return `<option value="${h}">${String(h).padStart(2, '0')}:00 (${ampm})</option>`;
}).join('');

async function initSettings() {
  const [s, st] = await Promise.all([api('/api/settings'), api('/api/status')]);
  if (!s.error) {
    $('setDailyOn').checked = s.daily_enabled === '1';
    $('setHour').value = s.daily_hour;
    $('setAlertsOn').checked = s.alerts_enabled === '1';
    $('setCooldown').value = s.alert_cooldown_hours;
  } else toast(s.error, 'err');

  const row = (label, ok, detail) => `<div class="status-row"><div>${label}${detail ? `<small>${esc(detail)}</small>` : ''}</div><span class="badge ${ok ? 'ok' : 'fail'}">${ok ? 'Connected' : 'Not configured'}</span></div>`;
  $('statusList').innerHTML = st.error ? `<div class="empty">${esc(st.error)}</div>` :
    row('📱 SMS gateway (Africa\'s Talking)', st.sms, st.sms ? (st.sandbox ? 'Sandbox mode: delivers to the simulator and verified numbers only' : 'Live mode') : 'Add AT_USERNAME and AT_API_KEY to .env') +
    row('🌦 Weather (OpenWeather)', st.weather, st.weather ? '' : 'Add OPENWEATHER_KEY to .env') +
    row('✨ AI advisor (Gemini)', st.ai, st.ai ? 'Model: ' + st.model : 'Add GEMINI_KEY to .env') +
    `<div class="status-row"><div>🗄 Data<small>${st.farmers} farmers · ${st.messages} messages stored</small></div><span class="badge ok">OK</span></div>`;
}

$('saveSettingsBtn').addEventListener('click', async () => {
  const r = await post('/api/settings', {
    daily_enabled: $('setDailyOn').checked,
    daily_hour: $('setHour').value,
    alerts_enabled: $('setAlertsOn').checked,
    alert_cooldown_hours: $('setCooldown').value
  });
  if (r.error) return setHint($('settingsMsg'), r.error, 'err');
  setHint($('settingsMsg'), 'Settings saved.', 'ok');
  toast('Settings saved');
});

$('pwBtn').addEventListener('click', async () => {
  const msg = $('pwMsg');
  const cur = $('pwCur').value, n1 = $('pwNew').value, n2 = $('pwNew2').value;
  if (!cur || !n1) return setHint(msg, 'Fill in all the password fields.', 'warn');
  if (n1 !== n2) return setHint(msg, 'The new passwords do not match.', 'err');
  const r = await post('/api/password', { current: cur, next: n1 });
  if (r.error) return setHint(msg, r.error, 'err');
  setHint(msg, 'Password updated.', 'ok');
  toast('Password updated');
  ['pwCur', 'pwNew', 'pwNew2'].forEach(id => { $(id).value = ''; });
});

// ============================================================================
// START
// ============================================================================
// If the page reloaded right after registering, bring the receipt back until Close is pressed
try {
  const saved = JSON.parse(sessionStorage.getItem('agro_receipt') || 'null');
  if (saved && saved.f) {
    if (location.hash !== '#/register') location.hash = '#/register';
    showReceipt(saved.id, saved.f);
  }
} catch (e) {}

route();