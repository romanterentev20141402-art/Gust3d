// Ржавый остров 3D. Запуск: npm install ws  затем  node game.js
const http = require('http');
const { WebSocketServer } = require('ws');

const W = 2400, T = 48, PORT = process.env.PORT || 3000;
const server = http.createServer((q, r) => {
  r.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  r.end(PAGE + '<script>(' + client + ')()</script></body></html>');
});
const wss = new WebSocketServer({ server, maxPayload: 1024, perMessageDeflate: true });

const COST = {
  axe: { wood: 50, stone: 20 }, pick: { wood: 60, stone: 30 },
  plan: { wood: 20 }, hammer: { wood: 40 },
  floor: { wood: 30 }, wall: { wood: 40 }, door: { wood: 50 },
  upFloor: { stone: 30 }, upWall: { stone: 50 }
};
const TOOLS = ['rock', 'axe', 'pick', 'plan', 'hammer'];
const rnd = () => 60 + Math.random() * (W - 120);
let nid = 1, dirty = true;
const res = [], floors = {}, walls = {}, players = new Map(), saves = new Map();

function spawn(type) {
  res.push({ id: nid++, type, x: rnd(), y: rnd(), hp: 100 });
  dirty = true;
}
for (let i = 0; i < 90; i++) spawn('tree');
for (let i = 0; i < 45; i++) spawn('stone');

const can = (p, c) => Object.entries(COST[c]).every(([k, v]) => p[k] >= v);
const pay = (p, c) => Object.entries(COST[c]).forEach(([k, v]) => p[k] -= v);

function blocked(p, x, y) {
  if (x < 16 || y < 16 || x > W - 16 || y > W - 16) return true;
  for (const [k, w] of Object.entries(walls)) {
    if (w.kind === 'door' && w.owner === p.key) continue;
    const [gx, gy] = k.split(',').map(Number);
    const dx = x - Math.max(gx * T, Math.min(x, gx * T + T));
    const dy = y - Math.max(gy * T, Math.min(y, gy * T + T));
    if (dx * dx + dy * dy < 196) return true;
  }
  return res.some(o => Math.hypot(o.x - x, o.y - y) < 32);
}

const target = p => [Math.floor((p.x + Math.cos(p.a) * 55) / T), Math.floor((p.y + Math.sin(p.a) * 55) / T)];
const inFront = (p, x, y, range) =>
  Math.hypot(x - p.x, y - p.y) < range && Math.cos(Math.atan2(y - p.y, x - p.x) - p.a) > 0.4;

function respawn(p) {
  do { p.x = rnd(); p.y = rnd(); } while (blocked(p, p.x, p.y));
  p.hp = 100;
}

function hit(p) {
  const now = Date.now(), tool = TOOLS[p.sel];
  if (now - p.last < 450 || tool === 'plan') return;
  p.last = now; p.sw++;
  const [gx, gy] = target(p), key = gx + ',' + gy;
  if (tool === 'hammer') {
    const b = walls[key] || floors[key];
    const c = walls[key] ? 'upWall' : 'upFloor';
    if (b && b.owner === p.key && !b.stone && can(p, c)) {
      pay(p, c); b.stone = true; b.hp = 600; dirty = true;
    }
    return;
  }
  for (const o of players.values()) {
    if (o !== p && inFront(p, o.x, o.y, 55)) {
      o.hp -= tool === 'rock' ? 10 : 20;
      if (o.hp <= 0) { o.wood = o.stone = 0; respawn(o); }
      return;
    }
  }
  const i = res.findIndex(o => inFront(p, o.x, o.y, 70));
  if (i >= 0) {
    const o = res[i], tree = o.type === 'tree';
    const power = tool === (tree ? 'axe' : 'pick') ? 3 : 1;
    p[tree ? 'wood' : 'stone'] += 5 * power;
    o.hp -= 8 * power; dirty = true;
    if (o.hp <= 0) { res.splice(i, 1); setTimeout(spawn, 30000, o.type); }
    return;
  }
  const b = walls[key] || floors[key];
  if (b) {
    b.hp -= b.stone ? 5 : 20; dirty = true;
    if (b.hp <= 0) {
      if (walls[key]) delete walls[key]; else delete floors[key];
    }
  }
}

function build(p, kind) {
  if (TOOLS[p.sel] !== 'plan' || !['floor', 'wall', 'door'].includes(kind) || !can(p, kind)) return;
  const [gx, gy] = target(p), key = gx + ',' + gy;
  if (gx < 0 || gy < 0 || gx >= W / T || gy >= W / T) return;
  const cx = gx * T + T / 2, cy = gy * T + T / 2;
  if (kind === 'floor') {
    if (floors[key] || res.some(o => Math.hypot(o.x - cx, o.y - cy) < 40)) return;
    floors[key] = { kind, hp: 200, owner: p.key };
  } else {
    if (!floors[key] || floors[key].owner !== p.key || walls[key]) return;
    if ([...players.values()].some(o => Math.abs(o.x - cx) < 38 && Math.abs(o.y - cy) < 38)) return;
    walls[key] = { kind, hp: 200, owner: p.key };
  }
  pay(p, kind); dirty = true;
}

wss.on('connection', ws => {
  let p;
  ws.on('message', raw => {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (!m) return;
    if (m.t === 'join' && !p) {
      const key = String(m.key).slice(0, 40);
      p = saves.get(key);
      if (p && [...players.values()].includes(p)) return ws.close();
      if (!p) {
        p = { id: nid++, key, wood: 0, stone: 0, has: ['rock'], sel: 0, a: 0, sw: 0, last: 0 };
        respawn(p); saves.set(key, p);
      }
      p.name = String(m.name || 'Выживший').slice(0, 14);
      p.dx = p.dy = 0;
      players.set(ws, p); dirty = true;
      return;
    }
    if (!p) return;
    if (m.t === 'input') {
      const x = +m.x || 0, y = +m.y || 0, len = Math.max(1, Math.hypot(x, y));
      p.dx = x / len; p.dy = y / len;
      if (Number.isFinite(m.a)) p.a = m.a;
      p.hold = !!m.hit;
    }
    if (m.t === 'name') p.name = String(m.name || 'Выживший').slice(0, 14);
    if (m.t === 'sel' && p.has.includes(TOOLS[m.i])) p.sel = m.i;
    if (m.t === 'craft' && TOOLS.includes(m.id) && m.id !== 'rock' && !p.has.includes(m.id) && can(p, m.id)) {
      pay(p, m.id); p.has.push(m.id);
    }
    if (m.t === 'build') build(p, m.kind);
  });
  ws.on('close', () => players.delete(ws));
});

setInterval(() => {
  for (const p of players.values()) {
    const nx = p.x + p.dx * 9, ny = p.y + p.dy * 9;
    if (!blocked(p, nx, p.y)) p.x = nx;
    if (!blocked(p, p.x, ny)) p.y = ny;
    if (p.hold) hit(p);
  }
  const list = [...players.values()].map(p => ({
    id: p.id, name: p.name, x: p.x, y: p.y, a: p.a, hp: p.hp, sw: p.sw, tool: TOOLS[p.sel]
  }));
  const world = dirty ? { res, floors, walls } : undefined;
  dirty = false;
  for (const [ws, p] of players) {
    const me = { id: p.id, key: p.key, wood: p.wood, stone: p.stone, has: p.has, sel: p.sel };
    ws.send(JSON.stringify({ list, me, world }));
  }
}, 50);

server.listen(PORT, () => console.log('Открой http://localhost:' + PORT));

// ===== Страница =====
const PAGE = `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,user-scalable=no,viewport-fit=cover">
<title>Ржавый остров</title>
<style>
*{margin:0;padding:0;box-sizing:border-box;user-select:none;-webkit-user-select:none;touch-action:none}
body{overflow:hidden;background:#3d4a2c;color:#eee3cf;font:bold 13px system-ui,sans-serif}
canvas{display:block}
.p{position:fixed;background:#211d19cc;border:2px solid #6b5f50;border-radius:6px;color:inherit;font:inherit;padding:8px}
#info{top:8px;left:8px}
#craft{top:8px;right:8px}
#menu{top:52px;right:8px;display:none;flex-direction:column;gap:5px}
button{background:#4a4036;color:inherit;border:1px solid #8a7a64;border-radius:4px;padding:8px;font:inherit}
button:disabled{opacity:.4}
.on{border-color:#e0672f;background:#7a3a1c}
#bar,#kinds{position:fixed;left:50%;transform:translateX(-50%);display:flex;gap:4px}
#bar{bottom:calc(8px + env(safe-area-inset-bottom))}
#bar button{width:58px;height:54px;font-size:11px}
#kinds{bottom:calc(70px + env(safe-area-inset-bottom));display:none}
#stick,#hit{position:fixed;bottom:110px;border-radius:50%;border:2px solid #eee3cf66;background:#0003}
#stick{left:18px;width:120px;height:120px}
#knob{position:absolute;left:36px;top:36px;width:44px;height:44px;border-radius:50%;background:#eee3cf99}
#hit{right:18px;width:92px;height:92px;line-height:88px;text-align:center}
#join{position:fixed;inset:0;background:#211d19;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px}
input{padding:10px;font-size:16px;user-select:text;-webkit-user-select:text;touch-action:auto}
</style>
</head>
<body>
<canvas id="c"></canvas>
<div class="p" id="info"></div>
<button class="p" id="craft">Крафт</button>
<div class="p" id="menu"></div>
<div id="kinds"></div>
<div id="bar"></div>
<div id="stick"><div id="knob"></div></div>
<div id="hit">Удар</div>
<div id="join">
  <h1>Ржавый остров</h1>
  <input id="nick" placeholder="Твой ник" maxlength="14">
  <button id="play">Играть</button>
</div>
<script src="https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js"></script>
`;

// ===== Клиент (выполняется в браузере) =====
function client() {

const $ = id => document.getElementById(id), cv = $('c'), T = 48, W = 2400;
const NAMES = { rock:'Камень', axe:'Топор', pick:'Кирка', plan:'План', hammer:'Киянка', floor:'Фундамент', wall:'Стена', door:'Дверь' };
const PRICE = { axe:'50 дер, 20 кам', pick:'60 дер, 30 кам', plan:'20 дер', hammer:'40 дер' };
let ws, me, list = [], world = { res:[], floors:{}, walls:{} }, kind = 'floor';
let mx = 0, my = 0, ang = 0, hold = false, cam = { x:0, y:0 };
const view = {}, send = o => ws && ws.readyState === 1 && ws.send(JSON.stringify(o));

let key = Math.random().toString(36).slice(2);
try { key = localStorage.key_ri || (localStorage.key_ri = key); } catch {}

const R = new THREE.WebGLRenderer({ canvas: cv, antialias: true });
R.setPixelRatio(Math.min(devicePixelRatio, 2));
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(50, 1, 1, 3000);
scene.background = new THREE.Color('#9fbfcc');
scene.fog = new THREE.Fog('#9fbfcc', 500, 1100);
scene.add(new THREE.HemisphereLight('#dfefff', '#4a4030', .8));
const sun = new THREE.DirectionalLight('#ffe6bd', .7);
sun.position.set(1, 2, 1); scene.add(sun);
function resize() { R.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); }
onresize = resize; resize();

$('play').onclick = () => {
  if (ws && ws.readyState < 2) return; // уже подключаемся
  ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host);
  ws.onopen = () => { send({ t:'join', name:$('nick').value, key }); $('join').style.display = 'none'; };
  ws.onmessage = e => {
    const d = JSON.parse(e.data);
    list = d.list; if (d.world) world = d.world;
    const old = JSON.stringify(me); me = d.me;
    if (old !== JSON.stringify(me)) hud();
  };
  ws.onclose = () => { $('join').style.display = 'flex'; me = null; };
};

function btn(parent, text, fn, on, off) {
  const b = document.createElement('button');
  b.textContent = text; b.onpointerdown = fn; b.disabled = off;
  if (on) b.className = 'on';
  $(parent).append(b);
}
function hud() {
  $('info').textContent = `Дерево ${me.wood}  Камень ${me.stone}`;
  for (const id of ['bar','menu','kinds']) $(id).innerHTML = '';
  ['rock','axe','pick','plan','hammer'].forEach((t, i) =>
    btn('bar', NAMES[t], () => send({ t:'sel', i }), me.sel === i, !me.has.includes(t)));
  for (const id in PRICE)
    btn('menu', `${NAMES[id]}: ${PRICE[id]}`, () => send({ t:'craft', id }), false, me.has.includes(id));
  const planning = me.sel === 3;
  $('kinds').style.display = planning ? 'flex' : 'none';
  [['floor',30],['wall',40],['door',50]].forEach(([k, c]) =>
    btn('kinds', `${NAMES[k]} ${c}`, () => { kind = k; hud(); }, kind === k));
  $('hit').textContent = planning ? 'Строить' : me.sel === 4 ? 'В камень' : 'Удар';
}
$('craft').onclick = () => $('menu').style.display = $('menu').style.display === 'flex' ? 'none' : 'flex';

let stickId = null;
function move(e) {
  if (e.pointerId !== stickId) return;
  const r = $('stick').getBoundingClientRect();
  let x = (e.clientX - r.left - 60) / 45, y = (e.clientY - r.top - 60) / 45;
  const l = Math.max(1, Math.hypot(x, y)); mx = x / l; my = y / l;
  if (!cfg.fp) ang = Math.atan2(my, mx);
  $('knob').style.transform = `translate(${mx*38}px,${my*38}px)`;
}
function stop(e) {
  if (e.pointerId !== stickId) return;
  stickId = null; mx = my = 0; $('knob').style.transform = '';
}
$('stick').onpointerdown = e => { stickId = e.pointerId; $('stick').setPointerCapture(e.pointerId); move(e); };
$('stick').onpointermove = move;
$('stick').onpointerup = $('stick').onpointercancel = stop;
$('hit').onpointerdown = e => {
  $('hit').setPointerCapture(e.pointerId);
  if (me && me.sel === 3) send({ t:'build', kind }); else hold = true;
};
$('hit').onpointerup = $('hit').onpointercancel = () => hold = false;
setInterval(() => { const [x, y] = dir(); send({ t:'input', x, y, a:ang, hit:hold }); }, 50);

const mats = {}, geos = {};
const mat = c => mats[c] || (mats[c] = new THREE.MeshLambertMaterial({ color: c, flatShading: true }));
function mesh(parent, geo, c, x, y, z) {
  const m = new THREE.Mesh(geo, mat(c)); m.position.set(x, y, z); parent.add(m); return m;
}
const geo = (k, f) => geos[k] || (geos[k] = f());
const box = (p, w, h, d, c, x, y, z) => mesh(p, geo('b' + [w,h,d], () => new THREE.BoxGeometry(w,h,d)), c, x, y, z);
const ball = (p, r, c, x, y, z) => mesh(p, geo('s' + r, () => new THREE.SphereGeometry(r, 12, 10)), c, x, y, z);
const cyl = (p, a, b, h, c, x, y, z) => mesh(p, geo('c' + [a,b,h], () => new THREE.CylinderGeometry(a,b,h,8)), c, x, y, z);
const group = (p, x, y, z) => { const n = new THREE.Group(); n.position.set(x, y, z); p.add(n); return n; };

box(scene, W, 2, W, '#5d7040', W/2, -1, W/2);
box(scene, W*3, 2, W*3, '#2e5263', W/2, -5, W/2);
for (let i = 0; i < 600; i++) cyl(scene, 0, 2, 7, '#7d944f', i*397 % W, 3, i*631 % W);
const things = group(scene, 0, 0, 0);
const ghost = new THREE.Mesh(new THREE.BoxGeometry(T, 6, T), new THREE.MeshBasicMaterial({ color:'#7fd0ff', wireframe:true }));
scene.add(ghost);

function rebuild() {
  things.clear();
  for (const o of world.res) {
    const n = group(things, o.x, 0, o.y);
    n.rotation.y = o.id;
    if (o.type === 'tree') {
      cyl(n, 6, 10, 46, '#5b3d22', 0, 23, 0);
      [[30,42,'#2f4a24'],[24,62,'#385a2a'],[17,82,'#426b30']].forEach(([r,y,c]) => cyl(n, 0, r, 34, c, 0, y, 0));
    } else {
      mesh(n, geo('rock', () => new THREE.DodecahedronGeometry(19)), '#7d8084', 0, 11, 0);
      mesh(n, geo('rock2', () => new THREE.DodecahedronGeometry(9)), '#a3a6aa', 13, 7, 9);
    }
  }
  for (const [key, b] of Object.entries(world.floors)) {
    const [x, z] = key.split(',').map(v => v * T + T/2);
    for (let i = 0; i < 4; i++) box(things, T-1, 4, 11, b.stone ? '#77787a' : (i % 2 ? '#9a7446' : '#8a6740'), x, 2, z-18 + i*12);
  }
  for (const [key, b] of Object.entries(world.walls)) {
    const [x, z] = key.split(',').map(v => v * T + T/2);
    const main = b.stone ? '#8b8d91' : '#8d6538', dark = b.stone ? '#55575b' : '#5c4024';
    box(things, T-4, 40, T-4, main, x, 24, z);
    for (const dx of [-22, 22]) for (const dz of [-22, 22]) box(things, 6, 46, 6, dark, x+dx, 27, z+dz);
    for (const y of [17, 30]) box(things, T-3, 2, T-3, dark, x, y, z);
    box(things, T, 5, T, dark, x, 46, z);
    if (b.kind === 'door') for (const s of [-1, 1]) {
      box(things, 24, 34, 2, '#b08550', x, 21, z + s*22.5);
      box(things, 4, 4, 3, '#222222', x+7, 21, z + s*23.5);
    }
  }
}

function label() {
  const c = document.createElement('canvas'); c.width = 256; c.height = 64;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: false }));
  s.scale.set(64, 16, 1); s.position.y = 66; return s;
}

function makeHero(p) {
  const root = group(scene, p.x, 0, p.y), body = group(root, 0, 0, 0), skin = '#d6a077';
  const shirt = p.id === me.id ? '#b4532a' : '#3f6275';
  const legs = [-5, 5].map(z => {
    const leg = group(body, 0, 18, z);
    box(leg, 7, 14, 7, '#3b4038', 0, -7, 0);
    box(leg, 11, 5, 8, '#2c2a27', 2, -15, 0);
    box(leg, 8, 4, 8, '#4a4036', 0, -8, 0);
    return leg;
  });
  box(body, 11, 17, 19, shirt, 0, 27, 0);
  box(body, 12, 3, 20, '#3a2a1c', 0, 20, 0);
  box(body, 2, 3, 4, '#c9a94a', 6, 20, 0);
  box(body, 7, 15, 15, '#5a5f3a', -9, 28, 0);
  box(body, 8, 4, 16, '#3b3f25', -9, 34, 0);
  for (const z of [-6, 6]) box(body, 12, 17.5, 2, '#3b3f25', 0, 27, z);
  cyl(body, 3, 3, 4, skin, 0, 37, 0);
  ball(body, 8, skin, 0, 45, 0);
  ball(body, 8.4, '#4a2f1d', -2, 47, 0);
  for (const z of [-3, 3]) { ball(body, 1.2, '#222222', 7.4, 46, z); box(body, 1, 1, 4, '#4a2f1d', 7.6, 48.5, z); }
  box(body, 3, 3, 2, '#bd855f', 8.5, 44, 0);
  box(body, 2, 1, 5, '#7a4a3a', 7.5, 41, 0);
  const arms = [-13, 13].map(z => {
    const arm = group(body, 0, 34, z);
    box(arm, 6, 10, 6, shirt, 0, -4, 0);
    box(arm, 5, 8, 5, skin, 0, -12, 0);
    ball(arm, 3.4, skin, 0, -17, 0);
    return arm;
  });
  const hand = group(arms[1], 0, -17, 0), name = label();
  root.add(name);
  return { root, body, legs, arms, hand, name, x:p.x, y:p.y, a:p.a, sw:p.sw, t:-999 };
}

function setTool(h, tool) {
  h.tool = tool; h.hand.clear();
  const n = h.hand;
  if (tool === 'rock') mesh(n, geo('hr', () => new THREE.DodecahedronGeometry(5)), '#8d8f92', 3, -1, 0);
  else if (tool === 'plan') { box(n, 14, 1, 16, '#3f7fb5', 7, 0, 0); box(n, 8, 1.5, 2, '#ffffff', 7, 0, -3); box(n, 8, 1.5, 2, '#ffffff', 7, 0, 3); }
  else {
    box(n, 26, 3, 3, '#7a5a35', 10, 0, 0);
    if (tool === 'axe') box(n, 8, 12, 2, '#b9bcc0', 20, 5, 0);
    if (tool === 'hammer') box(n, 9, 16, 9, '#a9804c', 22, 0, 0);
    if (tool === 'pick') { box(n, 4, 18, 3, '#b9bcc0', 22, 0, 0); for (const s of [-1, 1]) box(n, 3, 7, 3, '#b9bcc0', 20, s*11, 0).rotation.z = s * .6; }
  }
}

function drawLabel(h, p) {
  const text = p.name + p.hp;
  if (h.text === text) return;
  h.text = text;
  const tex = h.name.material.map, g = tex.image.getContext('2d');
  g.clearRect(0, 0, 256, 64);
  g.font = 'bold 28px sans-serif'; g.textAlign = 'center';
  g.fillStyle = '#ffffff'; g.fillText(p.name, 128, 30);
  g.fillStyle = '#222222'; g.fillRect(64, 42, 128, 10);
  g.fillStyle = '#8fbf3f'; g.fillRect(64, 42, p.hp * 1.28, 10);
  tex.needsUpdate = true;
}

let built = null, sig = '', last = 0;
function draw(t) {
  requestAnimationFrame(draw);
  if (!me) return;
  const dt = Math.min(.05, (t - last) / 1000); last = t;
  if (built !== world) {
    built = world;
    const next = JSON.stringify([world.res.map(o => o.id),
      Object.entries(world.floors).map(([k, b]) => k + b.stone),
      Object.entries(world.walls).map(([k, b]) => k + b.stone)]);
    if (next !== sig) { sig = next; rebuild(); }
  }
  for (const p of list) {
    const h = view[p.id] || (view[p.id] = makeHero(p));
    const own = p.id === me.id, walking = own && (mx || my);
    const moving = walking || Math.hypot(p.x - h.x, p.y - h.y) > 2, step = moving ? Math.sin(t / 90) * .7 : 0;
    if (walking) {
      // свой игрок двигается сразу, не дожидаясь ответа сервера
      const [vx, vy] = dir(); h.x += vx * 180 * dt; h.y += vy * 180 * dt;
      const d = Math.hypot(p.x - h.x, p.y - h.y);
      if (d > 60) { h.x += (p.x - h.x) * (1 - 60 / d); h.y += (p.y - h.y) * (1 - 60 / d); }
    } else { h.x += (p.x - h.x) * .2; h.y += (p.y - h.y) * .2; }
    const face = own ? ang : p.a;
    h.a += Math.atan2(Math.sin(face - h.a), Math.cos(face - h.a)) * .35;
    h.root.position.set(h.x, 0, h.y);
    h.body.rotation.y = -h.a;
    if (p.sw !== h.sw) { h.sw = p.sw; h.t = t; }
    const swing = Math.sin(Math.max(0, 1 - (t - h.t) / 300) * Math.PI);
    h.legs[0].rotation.z = step; h.legs[1].rotation.z = -step;
    h.arms[0].rotation.z = -step;
    h.arms[1].rotation.z = .5 + swing * 1.7;
    if (h.tool !== p.tool) setTool(h, p.tool);
    drawLabel(h, p);
  }
  for (const id in view) if (!list.some(p => p.id == id)) { scene.remove(view[id].root); delete view[id]; }
  const self = view[me.id];
  if (!self) return;
  ghost.visible = me.sel >= 3;
  ghost.position.set((Math.floor((self.x + Math.cos(ang)*55) / T) + .5) * T, 5, (Math.floor((self.y + Math.sin(ang)*55) / T) + .5) * T);
  self.root.visible = !cfg.fp;
  vm.visible = true; cross.hidden = false;
  if (cfg.fp) {
    camera.position.set(self.x, 42, self.y);
    camera.lookAt(self.x + Math.cos(ang) * 100, 42 - pitch, self.y + Math.sin(ang) * 100);
    const my_ = list.find(p => p.id === me.id);
    if (my_ && vmTool.tool !== my_.tool) setTool(vmTool, my_.tool);
    vm.rotation.x = -Math.sin(Math.max(0, 1 - (t - self.t) / 300) * Math.PI) * .7;
  } else {
    vm.visible = false; cross.hidden = true;
    camera.position.set(self.x, 270, self.y + 230);
    camera.lookAt(self.x, 20, self.y - 20);
  }
  count.textContent = 'Игроков онлайн: ' + list.length;
  R.render(scene, camera);
}
requestAnimationFrame(draw);
const cfg = { fp: true, sens: 5, nick: '', hd: true };
try { Object.assign(cfg, JSON.parse(localStorage.cfg_ri || '{}')); } catch {}
let pitch = 0, look = null;
function dir() {
  if (!cfg.fp) return [mx, my];
  const c = Math.cos(ang), n = Math.sin(ang);
  return [-my * c - mx * n, -my * n + mx * c];
}
function add(tag, css, html) {
  const e = document.createElement(tag);
  e.className = 'p'; e.style.cssText = css; e.innerHTML = html || '';
  document.body.insertBefore(e, $('join')); return e;
}
const count = add('div', 'top:52px;left:8px');
const gear = add('button', 'top:8px;right:90px', 'Настройки');
const panel = add('div', 'top:52px;left:50%;transform:translateX(-50%);width:240px;display:none;z-index:2',
  '<button id="view"></button><p>Чувствительность</p><input id="sens" type="range" min="1" max="10" style="width:100%">' +
  '<p>Ник</p><input id="name2" maxlength="14" style="width:100%"><br><br><button id="hd"></button>');
const cross = add('div', 'left:50%;top:50%;width:6px;height:6px;padding:0;margin:-3px;border-radius:50%;background:#fff;pointer-events:none');

function apply() {
  $('view').textContent = 'Вид: ' + (cfg.fp ? 'от первого лица' : 'сверху');
  $('hd').textContent = 'Графика: ' + (cfg.hd ? 'чёткая' : 'быстрая');
  R.setPixelRatio(cfg.hd ? Math.min(devicePixelRatio, 2) : 1); resize();
  try { localStorage.cfg_ri = JSON.stringify(cfg); } catch {}
}
gear.onclick = () => panel.style.display = panel.style.display === 'none' ? 'block' : 'none';
$('view').onclick = () => { cfg.fp = !cfg.fp; apply(); };
$('hd').onclick = () => { cfg.hd = !cfg.hd; apply(); };
$('sens').value = cfg.sens;
$('sens').oninput = e => { cfg.sens = +e.target.value; apply(); };
$('name2').value = $('nick').value = cfg.nick;
$('name2').onchange = e => { cfg.nick = $('nick').value = e.target.value; apply(); send({ t:'name', name:cfg.nick }); };

// обзор свайпом по экрану
cv.onpointerdown = e => { if (!look) { look = { id:e.pointerId, x:e.clientX, y:e.clientY }; cv.setPointerCapture(e.pointerId); } };
cv.onpointermove = e => {
  if (!look || e.pointerId !== look.id || !cfg.fp) return;
  ang += (e.clientX - look.x) * cfg.sens * .0012;
  pitch = Math.max(-60, Math.min(90, pitch + (e.clientY - look.y) * cfg.sens * .08));
  look.x = e.clientX; look.y = e.clientY;
};
cv.onpointerup = cv.onpointercancel = e => { if (look && e.pointerId === look.id) look = null; };

// руки и инструмент перед камерой
const vm = group(camera, 9, -9, -22), vmTool = { hand: group(vm, 0, 0, 0) };
vmTool.hand.rotation.set(0, Math.PI / 2, .35, 'YXZ');
vm.scale.setScalar(.7);
box(vm, 5, 5, 14, '#b4532a', 1, -3, 10);
ball(vm, 3.4, '#d6a077', 0, -1, 1);
scene.add(camera);
apply();
}
