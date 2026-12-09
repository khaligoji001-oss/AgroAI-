// Backend URL: same origin when served by Express (port 3000), otherwise the local Node server
const API = location.port === '3000' ? '' : 'http://localhost:3000';
/* Particle network + rain-drop glow animation */
const cv=document.getElementById('c'),x=cv.getContext('2d');let W,H,mouse={x:-999,y:-999};
const resize=()=>{W=cv.width=innerWidth;H=cv.height=innerHeight};resize();addEventListener('resize',resize);
const P=Array.from({length:90},()=>({x:Math.random()*innerWidth,y:Math.random()*innerHeight,
  vx:(Math.random()-.5)*.5,vy:-Math.random()*.6-.1,r:Math.random()*2.2+.8}));
addEventListener('mousemove',e=>{mouse={x:e.clientX,y:e.clientY};
  const c=document.getElementById('card'),r=c.getBoundingClientRect();
  c.style.transform=`perspective(900px) rotateY(${(e.clientX-r.left-r.width/2)/45}deg) rotateX(${-(e.clientY-r.top-r.height/2)/45}deg)`});
(function loop(){
  x.clearRect(0,0,W,H);
  for(const p of P){
    const dx=mouse.x-p.x,dy=mouse.y-p.y,d=Math.hypot(dx,dy);
    if(d<160){p.x-=dx/d*.6;p.y-=dy/d*.6}
    p.x+=p.vx;p.y+=p.vy;
    if(p.y<-10){p.y=H+10;p.x=Math.random()*W} if(p.x<-10)p.x=W+10; if(p.x>W+10)p.x=-10;
    x.beginPath();x.arc(p.x,p.y,p.r,0,7);x.fillStyle='rgba(120,255,170,.85)';x.shadowBlur=12;x.shadowColor='#3ddc84';x.fill();
  }
  x.shadowBlur=0;
  for(let i=0;i<P.length;i++)for(let j=i+1;j<P.length;j++){
    const d=Math.hypot(P[i].x-P[j].x,P[i].y-P[j].y);
    if(d<110){x.strokeStyle=`rgba(90,255,160,${.18*(1-d/110)})`;x.beginPath();x.moveTo(P[i].x,P[i].y);x.lineTo(P[j].x,P[j].y);x.stroke()}
  }
  requestAnimationFrame(loop);
})();

/* Login / Register */
let mode = 'login';
const msg = document.getElementById('err');
function showErr(t, ok) { msg.className = ok ? 'ok' : ''; msg.textContent = t; }
function setMode(m) {
  mode = m;
  document.querySelectorAll('.reg').forEach(f => f.hidden = m !== 'register');
  go.textContent = m === 'login' ? 'Sign in' : 'Create admin account';
  subtitle.textContent = m === 'login' ? 'Weather-smart advisory for every farmer' : 'Register a new administrator';
  p.autocomplete = m === 'login' ? 'current-password' : 'new-password';
  document.getElementById('switch').innerHTML = m === 'login'
    ? 'Need an admin account? <a href="#" id="sw">Register</a>'
    : 'Already have an account? <a href="#" id="sw">Sign in</a>';
  document.getElementById('sw').onclick = e => { e.preventDefault(); showErr(''); setMode(m === 'login' ? 'register' : 'login'); };
}
async function submit() {
  showErr('');
  const body = { username: u.value.trim(), password: p.value };
  if (mode === 'register') {
    if (p.value !== p2.value) return showErr('Passwords do not match');
    body.inviteCode = code.value;
  }
  let r, j;
  try {
    r = await fetch(API + (mode === 'login' ? '/api/login' : '/api/register'),
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    j = await r.json();
  } catch { return showErr('Cannot reach the server. Is it running?'); }
  if (!r.ok) return showErr(j.error || 'Request failed');
  if (mode === 'register') {
    p.value = p2.value = code.value = '';
    setMode('login');
    return showErr('Account created. You can sign in now.', true);
  }
  localStorage.setItem('agro_token', j.token);
  location.href = 'dashboard.html';
}
go.onclick = submit;
[u, p, p2, code].forEach(i => i.addEventListener('keydown', e => e.key === 'Enter' && submit()));
setMode('login');