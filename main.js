// Words Go Up: first walkable prototype.
// A small round world (radius 107 m), Ouli walking on it, Fabric's house, props and goat,
// toon shading with ink outlines, and one person who talks through the NPC brain.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OutlineEffect } from 'three/addons/effects/OutlineEffect.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { makeTerrain } from './terrain.js';
import { loadDressing } from './dressing.js';

const R = 107;
// The NPC brain runs on this PC during development. A shared copy has none, and uses hand-written lines.
// Add ?offline to the address to try the hand-written conversations locally.
const BRAIN = /^(127\.0\.0\.1|localhost)$/.test(location.hostname) && !/offline/.test(location.search) ? 'http://127.0.0.1:8790' : null;
const ASSET = (id) => (/^(127\.0\.0\.1|localhost)$/.test(location.hostname) ? `/assets/${id}/latest/result.glb` : `assets/${id}.gltf.json`);
const WORLD = /^(127\.0\.0\.1|localhost)$/.test(location.hostname) ? '/world/' : 'world/';
const INK = new THREE.Color('#22303a');
const UP0 = new THREE.Vector3(0, 1, 0);

// ---------- renderer, scene, look ----------
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
document.body.appendChild(renderer.domElement);
const effect = new OutlineEffect(renderer, { defaultThickness: 0.0035, defaultColor: INK.toArray(), defaultAlpha: 1 });

const scene = new THREE.Scene();
const SKY = new THREE.Color('#c9dcd6');
scene.background = SKY;
scene.fog = new THREE.Fog(SKY, 28, 95);
const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.1, 400);

// Three flat tones: lit, middle, shadow.
const ramp = new Uint8Array([90, 90, 90, 255, 175, 175, 175, 255, 255, 255, 255, 255]);
const gradientMap = new THREE.DataTexture(ramp, 3, 1, THREE.RGBAFormat);
gradientMap.minFilter = gradientMap.magFilter = THREE.NearestFilter;
gradientMap.needsUpdate = true;
const toon = (color, extra = {}) => new THREE.MeshToonMaterial({ color, gradientMap, ...extra });

scene.add(new THREE.HemisphereLight('#f4efe0', '#7d968f', 1.25));
const sun = new THREE.DirectionalLight('#fff3dc', 2.2);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -26, right: 26, top: 26, bottom: -26, near: 1, far: 90 });
sun.shadow.bias = -0.0006;
scene.add(sun, sun.target);

// ---------- the planet ----------
// The land comes from world/terrain.json: each area's own landform, from the world story.
const T = await (await fetch(WORLD + 'terrain.json')).json();
const AREA_NAMES = await fetch(WORLD + 'areas.json').then((r) => r.json()).catch(() => ({}));
const land = makeTerrain(T);
const groundR = (d) => R + land.heightAt(d);

// Ouli's home: Reedbank, on the rim above the Mere, where the story puts her.
const HOME = land.dirOf(T.start.lat, T.start.lon);
const HOME_N = UP0.clone().addScaledVector(HOME, -UP0.dot(HOME)).normalize(); // towards the Hill
const HOME_E = new THREE.Vector3().crossVectors(HOME_N, HOME);                 // towards +longitude
// A point on the planet, `east` and `north` metres from home.
function surface(east, north) {
  const d = Math.hypot(east, north);
  if (d < 1e-6) return HOME.clone();
  const t = HOME_E.clone().multiplyScalar(east / d).addScaledVector(HOME_N, north / d);
  return HOME.clone().multiplyScalar(Math.cos(d / R)).addScaledVector(t, Math.sin(d / R)).normalize();
}
// Local east/north metres of a direction near home (for painting the lane).
const localEN = (d) => [Math.atan2(d.dot(HOME_E), d.dot(HOME)) * R, Math.atan2(d.dot(HOME_N), d.dot(HOME)) * R];

// The dressing plan (world/dressing): where everything goes, and why. Buildings get level plots
// before the ground is built; lanes are painted into the ground.
const _t0 = performance.now();
const plan = await loadDressing(land, R, land.areas.map((a) => a.id), WORLD + 'dressing/');
for (const p of plan.plots) land.addPlot(p.dir, p.radius);
(window._wguT ??= []).push('plan ' + Math.round(performance.now() - _t0) + ' ms');
const LANE_COLOUR = { road: '#b9a98a', street: '#b8ad92', lane: '#cbbf98', track: '#c2b38c', railway: '#8e8a80', boardwalk: '#a88462', walkway: '#a88462', path: '#cbbf98', stairs: '#a3a79e', bridge: '#9c8a6a', ditch: '#7c93a8', channel: '#7c93a8', brook: '#7c93a8', leat: '#7c93a8', drain: '#6e746f', gutter: '#6e746f', row: '#9fb47e', wall: '#a3a79e', hedge: '#5e8c5a', ferry: '#7c93a8', stakes: '#a88462', markers: '#a3a79e' };
const laneDist = (d) => (plan.laneAt(d, 1) ? 0 : 1e9); // kept for older callers

const _t1 = performance.now();
const planetGeo = new THREE.SphereGeometry(R, 380, 260);
// Building the ground takes a few seconds, so the result is kept in this browser (IndexedDB),
// keyed by the terrain and plan it came from. A changed map or plan builds it afresh.
{
  const pos = planetGeo.attributes.position;
  const key = 'ground-v1-' + hashText(JSON.stringify(T) + JSON.stringify(plan.plots.map((p) => [p.dir.toArray(), p.radius])) + Object.keys(plan.lanes).length + pos.count);
  const cached = await groundCache('get', key);
  if (cached && cached.pos.length === pos.array.length) {
    pos.array.set(cached.pos);
    planetGeo.setAttribute('color', new THREE.BufferAttribute(cached.col, 3));
  } else {
    const col = new Float32Array(pos.count * 3), v = new THREE.Vector3(), c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).normalize();
      const h = land.sample(v, c);
      const ln = plan.laneAt(v);
      if (ln) c.set(LANE_COLOUR[ln.kind] ?? '#cbbf98');
      col.set([c.r, c.g, c.b], i * 3);
      v.multiplyScalar(R + h); pos.setXYZ(i, v.x, v.y, v.z);
    }
    planetGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    groundCache('put', key, { pos: new Float32Array(pos.array), col });
  }
  pos.needsUpdate = true;
  planetGeo.computeVertexNormals();
}
function hashText(str) { let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); }
function groundCache(op, key, value) {
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open('words-go-up', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('ground');
      req.onerror = () => resolve(null);
      req.onsuccess = () => {
        try {
          const db = req.result, tx = db.transaction('ground', op === 'get' ? 'readonly' : 'readwrite'), st = tx.objectStore('ground');
          if (op === 'get') { const g = st.get(key); g.onsuccess = () => resolve(g.result ?? null); g.onerror = () => resolve(null); }
          else { st.clear(); st.put(value, key); tx.oncomplete = () => resolve(true); tx.onerror = () => resolve(null); }
        } catch { resolve(null); }
      };
    } catch { resolve(null); }
  });
}
(window._wguT ??= []).push('ground ' + Math.round(performance.now() - _t1) + ' ms');
const planet = new THREE.Mesh(planetGeo, toon('#ffffff', { vertexColors: true }));
// The ground gets no outline: an outline around the whole planet would cover the view.
planet.material.userData.outlineParameters = { visible: false };
planet.receiveShadow = true;
scene.add(planet);

// Water: the Mere fills everything below its level; the upland Lake and Quarry Pond sit higher.
const waterMat = toon('#7c93a8', { transparent: true, opacity: 0.92 });
waterMat.userData.outlineParameters = { visible: false };
scene.add(new THREE.Mesh(new THREE.SphereGeometry(R, 220, 150), waterMat));
for (const a of land.areas.filter((x) => x.kind === 'basin' && x.water > 0)) {
  const cap = new THREE.Mesh(new THREE.SphereGeometry(R + a.water, 96, 24, 0, Math.PI * 2, 0, (a.reach * 0.85) / R), waterMat);
  cap.quaternion.setFromUnitVectors(UP0, a.dir);
  scene.add(cap);
}

// Stand an object on the planet at direction `up`, turned `yaw` radians about its own up.
function stand(obj, up, yaw = 0, sink = 0) {
  obj.position.copy(up).multiplyScalar(groundR(up) - sink);
  obj.quaternion.setFromUnitVectors(UP0, up).multiply(new THREE.Quaternion().setFromAxisAngle(UP0, yaw));
}

const rand = mulberry(7);

// ---------- assets from Fabric ----------
const loader = new GLTFLoader();
// Some hosts block data: URLs, so a .gltf.json with an embedded buffer is unpacked here and
// rebuilt as a binary .glb in memory before parsing.
async function loadEmbedded(url) {
  const json = await (await fetch(url)).json();
  const uri = json.buffers?.[0]?.uri ?? '';
  const b64 = uri.slice(uri.indexOf(',') + 1);
  const raw = atob(b64), bin = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bin[i] = raw.charCodeAt(i);
  delete json.buffers[0].uri;
  const enc = new TextEncoder().encode(JSON.stringify(json));
  const jsonPad = (4 - (enc.length % 4)) % 4, binPad = (4 - (bin.length % 4)) % 4;
  const total = 12 + 8 + enc.length + jsonPad + 8 + bin.length + binPad;
  const out = new ArrayBuffer(total), dv = new DataView(out), u8 = new Uint8Array(out);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
  dv.setUint32(12, enc.length + jsonPad, true); dv.setUint32(16, 0x4e4f534a, true);
  u8.set(enc, 20); u8.fill(0x20, 20 + enc.length, 20 + enc.length + jsonPad);
  const b0 = 20 + enc.length + jsonPad;
  dv.setUint32(b0, bin.length + binPad, true); dv.setUint32(b0 + 4, 0x004e4942, true);
  u8.set(bin, b0 + 8);
  return new Promise((res, rej) => loader.parse(out, '', res, rej));
}
const load = (url) => (url.endsWith('.gltf.json') ? loadEmbedded(url) : new Promise((res, rej) => loader.load(url, res, undefined, rej)));
const colliders = []; // { up, radius }

function toToon(root, { tint } = {}) {
  root.traverse((o) => {
    if (!o.isMesh) return;
    const src = Array.isArray(o.material) ? o.material : [o.material];
    const mats = src.map((m) => {
      const c = m.color ? m.color.clone() : new THREE.Color('#cccccc');
      if (tint && tint[m.name]) c.set(tint[m.name]);
      const t = toon(c); t.name = m.name; // keep names so a clone can be re-tinted
      return t;
    });
    o.material = Array.isArray(o.material) ? mats : mats[0];
    o.castShadow = true; o.receiveShadow = true;
  });
  return root;
}

const npcs = []; // { id, name, obj, head, kind }
let ouli, mixer, clips = {}, action;

// ---------- weather and the hood ----------
// It drizzles around home (Reedbank, where she starts) and clears further up the lane.
const DRY_SKY = new THREE.Color('#c9dcd6'), WET_SKY = new THREE.Color('#9fadae');
let rain = 1; // 0..1, smoothed
const hood = { up: null, down: null, isUp: true, busy: null };
function setHood(up) {
  hood.isUp = up;
  if (hood.up) hood.up.visible = up;
  if (hood.down) hood.down.visible = !up;
}
// Plays hood_off / hood_on and swaps the meshes halfway through. Without the clips, it just swaps.
function changeHood(up) {
  if (hood.busy || hood.isUp === up) return;
  const clip = clips[up ? 'hood_on' : 'hood_off'];
  if (!clip || Math.abs(player.speed) > 0.3) { setHood(up); return; }
  hood.busy = { clip, up, swapped: false };
  clip.reset().fadeIn(0.15).play(); action?.fadeOut(0.15);
}
function updateHood() {
  if (!hood.busy) {
    if (rain > 0.45 && !hood.isUp) changeHood(true);
    else if (rain < 0.08 && hood.isUp) changeHood(false);
    return;
  }
  const b = hood.busy, d = b.clip.getClip().duration;
  if (!b.swapped && b.clip.time >= d * 0.5) { setHood(b.up); b.swapped = true; }
  if (b.clip.time >= d - 0.01) { b.clip.fadeOut(0.2); action?.reset().fadeIn(0.2).play(); hood.busy = null; }
}

// ---------- faces ----------
// Fabric models heads without features. The game draws the face: simple ink eyes and mouth,
// a few expressions, blinking, so emotion reads from a distance.
const FACE_KINDS = ['neutral', 'happy', 'warm', 'amused', 'sad', 'surprised', 'shy', 'put_out', 'thinking', 'blink'];
const faceTex = {};
for (const k of FACE_KINDS) {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#22303a'; g.strokeStyle = '#22303a'; g.lineCap = 'round'; g.lineWidth = 6;
  const eye = (x) => {
    if (k === 'blink' || k === 'happy' || k === 'amused') { g.beginPath(); g.arc(x, 60, 9, Math.PI * 1.1, Math.PI * 1.9); g.stroke(); return; }
    const h = k === 'surprised' ? 15 : k === 'sad' || k === 'put_out' ? 9 : 12;
    g.beginPath(); g.ellipse(x, 58, 6.5, h, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#ffffff'; g.beginPath(); g.arc(x + 2, 53, 2.4, 0, Math.PI * 2); g.fill(); g.fillStyle = '#22303a';
  };
  eye(42); eye(86);
  if (k === 'sad' || k === 'put_out') { g.lineWidth = 4; g.beginPath(); g.moveTo(32, k === 'sad' ? 40 : 44); g.lineTo(52, k === 'sad' ? 44 : 40); g.moveTo(76, k === 'sad' ? 44 : 40); g.lineTo(96, k === 'sad' ? 40 : 44); g.stroke(); g.lineWidth = 6; }
  g.beginPath();
  if (k === 'happy' || k === 'amused' || k === 'warm') g.arc(64, 82, k === 'warm' ? 8 : 11, 0.15 * Math.PI, 0.85 * Math.PI);
  else if (k === 'surprised') g.ellipse(64, 90, 5, 7, 0, 0, Math.PI * 2);
  else if (k === 'sad') g.arc(64, 98, 9, 1.2 * Math.PI, 1.8 * Math.PI);
  else if (k === 'put_out') { g.moveTo(56, 90); g.lineTo(72, 88); }
  else { g.moveTo(58, 88); g.lineTo(70, 88); }
  if (k === 'surprised') g.fill(); else g.stroke();
  if (k === 'shy' || k === 'warm' || k === 'happy') { g.fillStyle = 'rgba(214,120,110,.45)'; g.beginPath(); g.ellipse(30, 78, 9, 5, 0, 0, 7); g.ellipse(98, 78, 9, 5, 0, 0, 7); g.fill(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; faceTex[k] = t;
}
const faces = []; // { root, head, mesh, mood, blinkAt, up, fwd, size }
function addFace(root, { up = 0.07, fwd = 0.118, size = 0.17 } = {}) {
  const head = root.getObjectByName('head');
  if (!head) return null;
  const mat = new THREE.MeshBasicMaterial({ map: faceTex.neutral, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 });
  mat.userData.outlineParameters = { visible: false };
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
  scene.add(mesh);
  const f = { root, head, mesh, mood: 'neutral', blinkAt: performance.now() + 1500 + Math.random() * 3000, up, fwd, size };
  faces.push(f);
  return f;
}
const _hp = new THREE.Vector3(), _q = new THREE.Quaternion(), _ax = new THREE.Vector3();
function updateFaces(now) {
  for (const f of faces) {
    const s = f.root.scale.x;
    f.head.getWorldPosition(_hp);
    f.root.getWorldQuaternion(_q);
    f.mesh.quaternion.copy(_q);
    f.mesh.position.copy(_hp).add(_ax.set(0, f.up * s, f.fwd * s).applyQuaternion(_q));
    f.mesh.scale.setScalar(f.size * s);
    const blinking = now > f.blinkAt && now < f.blinkAt + 130;
    if (now > f.blinkAt + 130) f.blinkAt = now + 2200 + Math.random() * 3500;
    f.mesh.material.map = blinking && !['happy', 'amused'].includes(f.mood) ? faceTex.blink : (faceTex[f.mood] ?? faceTex.neutral);
  }
}
// The world's own feelings shown with the nearest familiar face.
const MOOD_FACE = { draught: 'put_out', holding_heavy: 'thinking', handed_light: 'happy', spare: 'sad', counted: 'warm', waiting_round: 'sad', fog_call: 'surprised', gap_in_voices: 'sad', turn_sense: 'thinking', asking_fever: 'amused', settled: 'warm' };
const faceFor = (emotion) => (faceTex[emotion] ? emotion : MOOD_FACE[emotion] ?? 'neutral');

// Rain: each drop lives at a fixed place in the world and falls straight down there,
// so turning or moving the camera never drags the rain along. Drops that end up too far
// from Ouli are re-dropped near her.
const RAIN_N = 2200, RAIN_SPAN = 20;
const rainGeo = new THREE.BufferGeometry();
rainGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(RAIN_N * 6), 3));
const rainMat = new THREE.LineBasicMaterial({ color: '#e6eef0', transparent: true, opacity: 0.55, fog: false });
const rainLines = new THREE.LineSegments(rainGeo, rainMat);
rainLines.frustumCulled = false;
rainLines.userData.outlineParameters = { visible: false };
rainMat.userData.outlineParameters = { visible: false };
scene.add(rainLines);
const drops = []; // { dir, alt, v }
const _side = new THREE.Vector3(), _fwd = new THREE.Vector3();
function placeDrop(r, around, high) {
  _side.crossVectors(around, Math.abs(around.y) < 0.9 ? UP0 : new THREE.Vector3(1, 0, 0)).normalize();
  _fwd.crossVectors(_side, around).normalize();
  const e = (Math.random() - 0.5) * 2 * RAIN_SPAN, n = (Math.random() - 0.5) * 2 * RAIN_SPAN;
  r.dir = around.clone().addScaledVector(_side, e / R).addScaledVector(_fwd, n / R).normalize();
  r.alt = high ? 8 + Math.random() * 6 : Math.random() * 14;
  r.v = 9 + Math.random() * 4;
  r.ground = groundR(r.dir);
}
function updateRain(dt) {
  // Drizzle lives over the Mere, Reedbank and the Filter Beds, as the story's weather says.
  const { ws, sum } = land.weights(player.up);
  const RAINY = { reedbank: 1, the_mere: 1, filter_beds: 0.8 };
  let target = 0; land.areas.forEach((a, i) => { target += (RAINY[a.id] ?? 0) * ws[i] / sum; });
  target = THREE.MathUtils.clamp((target - 0.35) * 2.2, 0, 1);
  rain += (target - rain) * Math.min(1, dt * 0.8);
  scene.background.copy(DRY_SKY).lerp(WET_SKY, rain);
  scene.fog.color.copy(scene.background);
  scene.fog.near = 28 - 14 * rain; scene.fog.far = 95 - 40 * rain;
  sun.intensity = 2.2 - 1.2 * rain;
  rainLines.visible = rain > 0.02;
  rainMat.opacity = 0.55 * rain;
  if (!rainLines.visible) return;
  if (!drops.length) for (let i = 0; i < RAIN_N; i++) { const r = {}; placeDrop(r, player.up, false); drops.push(r); }
  const a = rainGeo.attributes.position.array;
  for (let i = 0; i < RAIN_N; i++) {
    const r = drops[i];
    r.alt -= r.v * dt;
    const far = r.dir.angleTo(player.up) * R > RAIN_SPAN * 1.2;
    if (r.alt < 0 || far) placeDrop(r, player.up, !far);
    const base = r.ground + r.alt;
    const x = r.dir.x * base, y = r.dir.y * base, z = r.dir.z * base;
    a.set([x, y, z, x - r.dir.x * 0.45, y - r.dir.y * 0.45, z - r.dir.z * 0.45], i * 6);
  }
  rainGeo.attributes.position.needsUpdate = true;
}

async function build() {
  // Always the newest version of each Fabric result.
  const [girl, house, kit, pole, goat, nature, tamsaGltf] = await Promise.all([
    load(ASSET('p0_06_girl_raincoat')),
    load(ASSET('p0_05_house_reedbank')),
    load(ASSET('p0_02_kit_street')),
    load(ASSET('p0_01_pole')),
    load(ASSET('p0_07_goat_modelgen')),
    load(ASSET('p0_08_kit_nature')).catch(() => null),
    load(ASSET('p0_09_npc_tamsa')).catch(() => null),
  ]);

  // Ouli.
  ouli = toToon(girl.scene);
  scene.add(ouli);
  mixer = new THREE.AnimationMixer(ouli);
  for (const c of girl.animations) clips[c.name] = mixer.clipAction(c);
  for (const n of ['hood_off', 'hood_on']) if (clips[n]) { clips[n].setLoop(THREE.LoopOnce, 1); clips[n].clampWhenFinished = true; }
  hood.up = ouli.getObjectByName('girl_raincoat_hood_up');
  hood.down = ouli.getObjectByName('girl_raincoat_hood_down');
  setHood(true); // it is raining at home
  addFace(ouli);
  action = clips.idle ?? Object.values(clips)[0];
  action?.play();

  // Tamsa the baker, a stand-in body for now: Ouli's rig, grown up, in a terracotta coat.
  // Oven Tamsa: Fabric's own model when it exists. Rigged and animated if her rig is finished,
  // otherwise standing still. Ouli's recoloured body is only the last resort.
  let tamsa, tMixer = null, tFaceOpts;
  const rigged = tamsaGltf && (() => { let ok = false; tamsaGltf.scene.traverse((o) => { if (o.isSkinnedMesh && o.name.startsWith('tamsa_')) ok = true; }); return ok; })();
  if (tamsaGltf && rigged) {
    tamsa = toToon(tamsaGltf.scene);
    tamsa.traverse((o) => { if (o.isMesh && o.name.startsWith('girl_')) o.visible = false; });
    tMixer = new THREE.AnimationMixer(tamsa);
    const idle = tamsaGltf.animations.find((c) => c.name === 'idle'); if (idle) tMixer.clipAction(idle).play();
    tFaceOpts = { up: 0.09, fwd: 0.15, size: 0.21 };
  } else if (tamsaGltf) {
    tamsa = new THREE.Group();
    tamsaGltf.scene.updateMatrixWorld(true);
    tamsaGltf.scene.traverse((o) => {
      if (!o.isMesh || !o.name.startsWith('tamsa_')) return;
      const m = new THREE.Mesh(o.geometry, o.material); m.name = o.name;
      m.applyMatrix4(o.matrixWorld); tamsa.add(m);
    });
    toToon(tamsa);
    const head = new THREE.Object3D(); head.name = 'head'; head.position.set(0, 1.37, 0); tamsa.add(head);
    tFaceOpts = { up: 0.09, fwd: 0.15, size: 0.21 };
  } else {
    tamsa = SkeletonUtils.clone(girl.scene);
    toToon(tamsa, { tint: { raincoat_yellow: '#b8674a', raincoat_shadow: '#8f4f39', boots_blue: '#6e5a6b', hair_dark: '#5a4a42' } });
    tamsa.scale.setScalar(1.32);
    tMixer = new THREE.AnimationMixer(tamsa);
    const tIdle = girl.animations.find((c) => c.name === 'idle');
    if (tIdle) tMixer.clipAction(tIdle).play();
  }
  // Tamsa stands at her oven on the Step bridge in the morning, where the plan puts her.
  const oven = plan.items.find((it) => it.owner === 'tamsa' && /oven/.test(it.what)) ?? plan.items.find((it) => it.owner === 'tamsa');
  const tUp = oven ? oven.dir.clone().addScaledVector(oven.fwd, 2.4 / R).normalize() : surface(-3.2, 9);
  standFacing(tamsa, tUp, oven ? oven.fwd : HOME_N);
  scene.add(tamsa);
  const tFace = addFace(tamsa, tFaceOpts);
  npcs.push({ id: 'tamsa', name: 'Oven Tamsa', kind: 'person', obj: tamsa, height: 1.75, mixer: tMixer, up: tUp, face: tFace });
  colliders.push({ up: tUp, radius: 0.5 });

  // Every Fabric piece we have, by id, ready to be instanced.
  const assets = {};
  for (const root of [nature?.scene, kit.scene].filter(Boolean)) for (const node of root.children) assets[node.name] = partsOf(node);
  assets.pole_utility_a = partsOf(pole.scene);
  assets.house_reedbank_a = partsOf(house.scene);
  assets.goat_resting_a = partsOf(goat.scene);

  // The hill goat is a living animal you can greet; the other goats are part of the dressing.
  const hg = plan.items.find((it) => it.owner === 'hill_goat');
  if (hg) {
    const gt = toToon(goat.scene.clone());
    standFacing(gt, hg.dir, hg.fwd);
    scene.add(gt);
    npcs.push({ id: 'hill_goat', name: 'the goat', kind: 'animal', obj: gt, height: 0.8, up: hg.dir });
    colliders.push({ up: hg.dir, radius: 0.7 });
  }
  placePlan(assets, plan.items.filter((it) => it !== hg));

  // Ouli starts outside Hesk's house at the end of the shore.
  const home = plan.items.find((it) => it.owner === 'hesk' && /house/.test(it.what));
  if (home) {
    player.up.copy(home.dir).addScaledVector(home.fwd, 5 / R).normalize();
    player.fwd.copy(home.fwd).projectOnPlane(player.up).normalize();
  }
  document.getElementById('loading').remove();
  (window._wguT ??= []).push('ready in ' + Math.round(performance.now()) + ' ms');
}

// Lowest ground within `foot` metres of the base, sampled in a ring, then sink a little.
const _sp = new THREE.Vector3(), _sq = new THREE.Quaternion(), _ss = new THREE.Vector3(), _sd = new THREE.Vector3(), _st = new THREE.Vector3();
function seat(m, foot) {
  m.decompose(_sp, _sq, _ss);
  const d = _sp.clone().normalize();
  const a1 = new THREE.Vector3().crossVectors(d, Math.abs(d.y) < 0.9 ? UP0 : new THREE.Vector3(1, 0, 0)).normalize();
  const a2 = new THREE.Vector3().crossVectors(d, a1);
  let low = groundR(d);
  for (let i = 0; i < 8; i++) {
    const ang = (i / 8) * Math.PI * 2;
    _st.copy(a1).multiplyScalar(Math.cos(ang)).addScaledVector(a2, Math.sin(ang));
    _sd.copy(d).addScaledVector(_st, (foot * _ss.x) / R).normalize();
    low = Math.min(low, groundR(_sd));
  }
  m.compose(d.multiplyScalar(low - 0.08), _sq, _ss);
}
// Geometry and materials of one Fabric piece, relative to the piece's own origin
// (a piece with several materials arrives as several meshes; keep them all).
function partsOf(node) {
  node.updateMatrixWorld(true);
  const inv = node.matrixWorld.clone().invert();
  const parts = [];
  node.traverse((o) => {
    if (!o.isMesh) return;
    toToon(o);
    const g = o.geometry.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld));
    parts.push({ geometry: g, material: o.material });
  });
  return parts;
}
function standFacing(obj, up, fwd) {
  const f = fwd.clone().projectOnPlane(up).normalize();
  const x = new THREE.Vector3().crossVectors(up, f);
  obj.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, up, f));
  obj.position.copy(up).multiplyScalar(groundR(up));
}

// Places every item in the plan. Fabric pieces we have are instanced; pieces Fabric hasn't built yet
// stand as survey stakes with a paper tag, so the plan is visible. Walk up to anything to read why it's there.
const FOOT = { tree_grandmother_oak_a: 1.6, tree_alder_a: 0.5, tree_coppice_hazel_a: 0.9, tree_coppice_willow_a: 0.7, tree_coppice_cut_a: 0.8, reeds_clump_a: 0.6, reeds_clump_b: 0.6, reeds_bundle_cut_a: 0.4, grass_tufts_a: 0.6, fern_clump_a: 0.5, stone_cluster_a: 0.5, stone_marker_a: 0.3, house_reedbank_a: 5, goat_resting_a: 0.4 };
const placed = []; // { dir, what, why, note, owner, missing }
const stakes = new THREE.Group();
function placePlan(assets, items) {
  const groups = {};
  for (const it of items) (groups[it.what] ??= []).push(it);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), basis = new THREE.Matrix4(), x = new THREE.Vector3();
  const missing = [];
  const r = mulberry(5);
  for (const [what, list] of Object.entries(groups)) {
    const parts = assets[what];
    for (const it of list) placed.push({ ...it, missing: !parts });
    if (!parts) { missing.push(...list); continue; }
    const wild = /^(tree_|reeds_|grass_|fern_|stone_)/.test(what);
    const mats = list.map((it) => {
      const f = it.fwd.clone().projectOnPlane(it.dir).normalize();
      x.crossVectors(it.dir, f);
      q.setFromRotationMatrix(basis.makeBasis(x, it.dir, f));
      const k = wild && it.kind !== 'at' ? 0.85 + r() * 0.3 : 1;
      m.compose(it.dir.clone().multiplyScalar(groundR(it.dir)), q, sc.set(k, k, k));
      seat(m, FOOT[what] ?? 0.6);
      if (/house|row|tower|oven/.test(what)) colliders.push({ up: it.dir, radius: Math.max(1, (FOOT[what] ?? 3) - 0.5) });
      else if (/^tree_/.test(what)) colliders.push({ up: it.dir, radius: 0.45 });
      return m.clone();
    });
    for (const part of parts) {
      const im = new THREE.InstancedMesh(part.geometry, part.material, mats.length);
      mats.forEach((mm, i) => im.setMatrixAt(i, mm));
      im.castShadow = !what.startsWith('grass'); im.receiveShadow = true;
      scene.add(im);
    }
  }
  // Survey stakes for what Fabric still has to build.
  if (missing.length) {
    const stakeG = new THREE.CylinderGeometry(0.035, 0.045, 1.3, 6).translate(0, 0.65, 0);
    const tagG = new THREE.BoxGeometry(0.34, 0.22, 0.02).translate(0, 1.15, 0.05);
    const st = new THREE.InstancedMesh(stakeG, toon('#a88462'), missing.length), tg = new THREE.InstancedMesh(tagG, toon('#f3ecdc'), missing.length);
    missing.forEach((it, i) => {
      const f = it.fwd.clone().projectOnPlane(it.dir).normalize();
      x.crossVectors(it.dir, f); q.setFromRotationMatrix(basis.makeBasis(x, it.dir, f));
      m.compose(it.dir.clone().multiplyScalar(groundR(it.dir) - 0.05), q, sc.set(1, 1, 1));
      st.setMatrixAt(i, m); tg.setMatrixAt(i, m);
    });
    stakes.add(st, tg); scene.add(stakes);
  }
}

// ---------- walking on a ball ----------
const keys = new Set();
addEventListener('keydown', (e) => {
  if (e.target.tagName === 'SELECT') return;
  const k = e.key.toLowerCase();
  keys.add(k);
  if (k === 'e') interact();
  // Space: a little hop, only from the ground and not mid-conversation.
  if (k === ' ' && !talking && player.jumpH === 0) { player.jumpV = 3.4; e.preventDefault(); }
  if (k === 'g') { stakes.visible = !stakes.visible; }
  if (k === 'f') { player.fast = !player.fast; devEl.dataset.fast = player.fast ? '1' : ''; }
});

// ---------- dev tools ----------
// F: very fast travel (30 m/s). The picker jumps to any area. The label shows where you are.
const devEl = document.createElement('div');
devEl.id = 'dev';
devEl.innerHTML = '<span id="where">…</span> <select id="jump"><option value="">jump to…</option></select> <span id="fastTag">FAST</span>';
document.body.appendChild(devEl);
const jumpEl = devEl.querySelector('#jump'), whereEl = devEl.querySelector('#where');
for (const a of land.areas) { const o = document.createElement('option'); o.value = a.id; o.textContent = AREA_NAMES[a.id]?.name ?? a.id; jumpEl.appendChild(o); }
jumpEl.addEventListener('change', () => {
  const a = land.areas.find((x) => x.id === jumpEl.value);
  if (a) {
    // Land a few metres off the area's centre, facing the planet's north (or along it at the poles).
    // Land partway to the area's edge, not at its centre (a basin's centre is under water).
    const d = a.dir.clone(); if (Math.abs(d.y) > 0.99) d.add(new THREE.Vector3(0.05, 0, 0.05)).normalize();
    { const toward = new THREE.Vector3(0, -Math.sign(d.y || 1), 0).projectOnPlane(d).normalize(); d.applyAxisAngle(new THREE.Vector3().crossVectors(d, toward).normalize(), (a.kind === 'basin' ? 0.75 : 0.25) * a.reach / R).normalize(); }
    player.up.copy(d);
    player.fwd.copy(UP0).projectOnPlane(d); if (player.fwd.lengthSq() < 1e-6) player.fwd.set(0, 0, 1).projectOnPlane(d); player.fwd.normalize();
  }
  jumpEl.value = ''; jumpEl.blur();
});
let whereT = 0;
// What is this, and why is it here? The nearest planned thing within a few metres.
const infoEl = document.createElement('div');
infoEl.id = 'info';
document.body.appendChild(infoEl);
const prettyId = (id) => id.replace(/_[a-z]$/, '').replace(/_/g, ' ');
let infoT = 0;
function updateInfo(dt) {
  infoT -= dt; if (infoT > 0) return; infoT = 0.25;
  let best = null, bd = 3.5;
  for (const p of placed) { const d = p.dir.angleTo(player.up) * R; if (d < bd && p.why) { bd = d; best = p; } }
  if (!best || talking) { infoEl.style.display = 'none'; return; }
  infoEl.style.display = '';
  infoEl.innerHTML = '';
  const h = document.createElement('b'); h.textContent = prettyId(best.what) + (best.missing ? '  (not built yet)' : ''); infoEl.appendChild(h);
  const w = document.createElement('div'); w.textContent = best.why; infoEl.appendChild(w);
  if (best.note) { const n = document.createElement('div'); n.className = 'note'; n.textContent = best.note; infoEl.appendChild(n); }
  if (best.owner) { const o = document.createElement('div'); o.className = 'owner'; o.textContent = 'belongs to: ' + best.owner; infoEl.appendChild(o); }
}
function updateWhere(dt) {
  updateInfo(dt);
  whereT -= dt; if (whereT > 0) return; whereT = 0.4;
  const a = land.areaAt(player.up);
  whereEl.textContent = (AREA_NAMES[a.id]?.name ?? a.id) + '  ·  ' + land.heightAt(player.up).toFixed(1) + ' m';
}
addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });

const player = { up: surface(0, -6), fwd: HOME_N.clone(), speed: 0, fast: false, jumpH: 0, jumpV: 0 };
player.fwd.projectOnPlane(player.up).normalize();
const camPos = new THREE.Vector3(), camLook = new THREE.Vector3();
let talking = null;

// Orbit camera: drag (mouse or touch) to turn round Ouli, scroll or pinch to zoom, double-click to reset.
const orbit = { yaw: 0, pitch: 0.42, dist: 4.8, touched: 0 };
const pointers = new Map();
let pinch = 0;
const canvas = renderer.domElement;
canvas.style.touchAction = 'none';
canvas.addEventListener('pointerdown', (e) => { pointers.set(e.pointerId, { x: e.clientX, y: e.clientY }); canvas.setPointerCapture(e.pointerId); });
canvas.addEventListener('pointerup', (e) => { pointers.delete(e.pointerId); pinch = 0; });
canvas.addEventListener('pointercancel', (e) => { pointers.delete(e.pointerId); pinch = 0; });
canvas.addEventListener('pointermove', (e) => {
  const prev = pointers.get(e.pointerId);
  if (!prev) return;
  if (pointers.size === 2) {
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const [a, b] = [...pointers.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    if (pinch) orbit.dist = THREE.MathUtils.clamp(orbit.dist * (pinch / d), 2.2, 14);
    pinch = d;
  } else {
    orbit.yaw -= (e.clientX - prev.x) * 0.008;
    orbit.pitch = THREE.MathUtils.clamp(orbit.pitch + (e.clientY - prev.y) * 0.005, 0.05, 1.35);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  }
  orbit.touched = performance.now();
});
canvas.addEventListener('wheel', (e) => { e.preventDefault(); orbit.dist = THREE.MathUtils.clamp(orbit.dist * (1 + e.deltaY * 0.001), 2.2, 14); orbit.touched = performance.now(); }, { passive: false });
canvas.addEventListener('dblclick', () => { Object.assign(orbit, { yaw: 0, pitch: 0.42, dist: 4.8 }); });

function step(dt) {
  const turn = (keys.has('a') || keys.has('arrowleft') ? 1 : 0) - (keys.has('d') || keys.has('arrowright') ? 1 : 0);
  const move = (keys.has('w') || keys.has('arrowup') ? 1 : 0) - (keys.has('s') || keys.has('arrowdown') ? 1 : 0);
  const target = talking ? 0 : move * (player.fast ? 30 : keys.has('shift') ? 3.5 : 2.3);
  player.speed += (target - player.speed) * Math.min(1, dt * 8);
  if (!talking && turn) player.fwd.applyAxisAngle(player.up, turn * 2.4 * dt).normalize();

  if (Math.abs(player.speed) > 0.01) {
    const axis = new THREE.Vector3().crossVectors(player.up, player.fwd).normalize();
    const ang = (player.speed * dt) / R;
    const nextUp = player.up.clone().applyAxisAngle(axis, ang).normalize();
    // Push out of anything solid (measured along the ground).
    for (const c of colliders) {
      const d = nextUp.angleTo(c.up) * R;
      if (d < c.radius + 0.35) {
        const away = nextUp.clone().sub(c.up).projectOnPlane(nextUp).normalize();
        const push = (c.radius + 0.35 - d) / R;
        nextUp.applyAxisAngle(new THREE.Vector3().crossVectors(nextUp, away).normalize(), push).normalize();
      }
    }
    const q = new THREE.Quaternion().setFromUnitVectors(player.up, nextUp);
    player.fwd.applyQuaternion(q).projectOnPlane(nextUp).normalize();
    player.up.copy(nextUp);
  }

  // Ouli: stand on the ball, face forward (the model faces +Z), walk or idle.
  if (ouli) {
    // Little hops: about half a metre, pulled back down by the planet.
    if (player.jumpV !== 0 || player.jumpH > 0) {
      player.jumpV -= 11 * dt;
      player.jumpH = Math.max(0, player.jumpH + player.jumpV * dt);
      if (player.jumpH === 0) player.jumpV = 0;
    }
    ouli.position.copy(player.up).multiplyScalar(groundR(player.up) + player.jumpH);
    const right = new THREE.Vector3().crossVectors(player.up, player.fwd);
    ouli.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, player.up, player.fwd));
    const want = Math.abs(player.speed) > 0.3 ? clips.walk : clips.idle;
    if (want && want !== action) { want.reset().fadeIn(0.2).play(); action?.fadeOut(0.2); action = want; }
    if (clips.walk) clips.walk.timeScale = Math.max(0.6, Math.abs(player.speed) / 2.3);
  }

  // Camera: orbits Ouli. Drag to turn it round her, scroll to zoom. When she walks,
  // it drifts back behind her unless you have just moved it.
  const p = player.up.clone().multiplyScalar(groundR(player.up));
  const moving = Math.abs(player.speed) > 0.3;
  if (moving && performance.now() - orbit.touched > 1500) orbit.yaw *= 1 - Math.min(1, dt * 1.6);
  const side = new THREE.Vector3().crossVectors(player.up, player.fwd).normalize();
  const dist = talking ? Math.min(orbit.dist, 3.4) : orbit.dist;
  const flat = player.fwd.clone().multiplyScalar(-Math.cos(orbit.yaw)).addScaledVector(side, Math.sin(orbit.yaw));
  const dir = flat.multiplyScalar(Math.cos(orbit.pitch)).addScaledVector(player.up, Math.sin(orbit.pitch)).normalize();
  const pivot = p.clone().addScaledVector(player.up, 1.0);
  const first = camPos.lengthSq() === 0; // start in place, not from the planet's centre
  camPos.lerp(pivot.clone().addScaledVector(dir, dist), first ? 1 : Math.min(1, dt * 6));
  // Looking a little past Ouli when behind her, straight at her when turned round.
  const ahead = 2.2 * Math.max(0, Math.cos(orbit.yaw));
  camLook.lerp(pivot.clone().addScaledVector(player.fwd, ahead), first ? 1 : Math.min(1, dt * 8));
  // Keep the camera above the ground.
  // Keep a clear view of Ouli: if a slope rises between her and the camera, lift the camera
  // over it (raise the angle) rather than letting it sink into the hillside.
  {
    const line = camPos.clone().sub(pivot), step = new THREE.Vector3(), dirS = new THREE.Vector3();
    let lift = 0;
    for (let i = 1; i <= 8; i++) {
      step.copy(pivot).addScaledVector(line, i / 8);
      dirS.copy(step).normalize();
      lift = Math.max(lift, groundR(dirS) + 0.5 - step.length());
    }
    if (lift > 0) camPos.addScaledVector(player.up, lift);
    const cd = camPos.clone().normalize(), floor = groundR(cd) + 0.4;
    if (camPos.length() < floor) camPos.setLength(floor);
  }
  camera.position.copy(camPos);
  camera.up.copy(player.up);
  camera.lookAt(camLook);

  // The sun keeps the same place in Ouli's sky, so there is no night side.
  // The sun keeps a fixed place in the local sky, set by the planet's own north and east,
  // so shadows stay put when Ouli or the camera turns. It follows her round the planet: no night side.
  const north = UP0.clone().addScaledVector(player.up, -UP0.dot(player.up));
  if (north.lengthSq() < 1e-6) north.set(0, 0, 1).projectOnPlane(player.up);
  north.normalize();
  const east = new THREE.Vector3().crossVectors(north, player.up);
  const sunDir = player.up.clone().addScaledVector(east, 0.55).addScaledVector(north, 0.35).normalize();
  sun.position.copy(p).addScaledVector(sunDir, 40);
  sun.target.position.copy(p);
}

// ---------- talking ----------
const bubbles = new Map(); // npc id -> element
const choicesEl = document.getElementById('choices');
let prompt = null;
let session = null;
try { session = localStorage.getItem('wgu-session'); } catch {}

async function api(path, body) {
  if (!BRAIN) throw new Error('offline');
  const res = await fetch(BRAIN + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(session ? { 'x-session': session } : {}) }, body: JSON.stringify(body ?? {}) });
  if (res.status === 401 && path !== '/api/session') { session = null; await ensureSession(); return api(path, body); }
  return res.json();
}
async function ensureSession() {
  if (session) return;
  const s = await api('/api/session', {});
  session = s.session;
  try { localStorage.setItem('wgu-session', session); } catch {}
}

function nearest() {
  let best = null, bd = 3.2;
  for (const n of npcs) { const d = player.up.angleTo(n.up) * R; if (d < bd) { bd = d; best = n; } }
  return best;
}

function say(n, text, who) {
  let el = bubbles.get(n.id);
  if (!el) { el = document.createElement('div'); el.className = 'bubble'; document.body.appendChild(el); bubbles.set(n.id, el); }
  el.innerHTML = '';
  if (who) { const w = document.createElement('span'); w.className = 'who'; w.textContent = who; el.appendChild(w); }
  el.appendChild(document.createTextNode(text));
  clearTimeout(el._t);
}
function hush(n, after = 0) { const el = bubbles.get(n.id); if (el) el._t = setTimeout(() => { el.remove(); bubbles.delete(n.id); }, after); }

function showChoices(n, list) {
  choicesEl.innerHTML = '';
  for (const c of list ?? []) {
    const b = document.createElement('button'); b.textContent = c;
    b.onclick = () => talkTurn(n, c);
    choicesEl.appendChild(b);
  }
}

async function talkTurn(n, choice) {
  choicesEl.innerHTML = '';
  say(n, '…', n.name);
  try {
    await ensureSession();
    const scene = { time: 'morning', weather: 'first dry morning after days of rain', place: 'Reedbank' };
    const r = await api('/api/talk', choice ? { npc: n.id, choice, scene } : { npc: n.id, scene });
    if (r.error) { say(n, 'Hm.', n.name); talking = null; hush(n, 2500); return; }
    say(n, r.line, n.name);
    if (n.face) n.face.mood = faceFor(r.emotion);
    if (r.ended) { talking = null; hush(n, 3500); } else showChoices(n, r.choices);
  } catch {
    offlineTurn(n, choice);
  }
}

// Hand-written conversations (world/offline.json) for when the brain can't be reached.
const OFFLINE = await fetch(WORLD + 'offline.json').then((r) => r.json()).catch(() => ({}));
// Offline people: greetings by how well they know Ouli, a few questions with follow-ups,
// a goodbye, a refusal with its way round, and the keeper's single ending line.
// How well someone knows her, remembered in this browser only.
const offlineBond = {};
try { Object.assign(offlineBond, JSON.parse(localStorage.getItem('wgu-bond') ?? '{}')); } catch {}
function offlineTurn(n, choice) {
  const o = OFFLINE[n.id];
  if (!o) { say(n, 'Hm.', n.name); talking = null; hush(n, 2500); return; }
  const pick = (a) => (Array.isArray(a) && a.length ? a[Math.floor(Math.random() * a.length)] : a ?? '…');
  const START = { hesk: 5, umla: 5, oskel: 5, ebbet: 5, pobb: 5, tiv: 5, keeper: 0 }; // fond at the start; strangers 0; most people know her
  const bond = offlineBond[n.id] ?? (o.starts_at === 'fond' ? 5 : o.starts_at === 'stranger' ? 0 : START[n.id] ?? 1);
  const level = bond >= 4 ? 'fond' : bond >= 1 ? 'familiar' : 'stranger';
  const done = (line, ms = 3000) => { say(n, line, n.name); talking = null; hush(n, ms); };
  if (!choice) {

    const g = Array.isArray(o.greet) ? o.greet : (o.greet?.[level] ?? o.greet?.familiar ?? o.greet?.stranger);
    say(n, pick(g), n.name);
    if (n.face) n.face.mood = level === 'stranger' ? 'neutral' : 'warm';
    n.asked = new Set(); n.follow = null;
    showChoices(n, o.ending ? ['Hello.'] : [...Object.keys(o.answers ?? {}), 'I should go.']);
    return;
  }
  if (choice === 'I should go.') {
    offlineBond[n.id] = bond + 1;
    try { localStorage.setItem('wgu-bond', JSON.stringify(offlineBond)); } catch {}
    done(pick(o.close));
    return;
  }
  if (o.ending) { done(o.ending, 5000); return; } // the keeper: a greeting, then only this
  const follow = n.follow && n.follow.q === choice ? n.follow : null;
  const answer = follow ? follow.a : o.answers?.[choice];
  if (!answer) { done(pick(o.close)); return; }
  say(n, answer, n.name);
  if (n.face) n.face.mood = 'happy';
  n.asked.add(choice);
  const f = !follow && o.follow?.[choice];
  n.follow = f ? { q: f.q ?? f.question ?? Object.keys(f)[0], a: f.a ?? f.answer ?? Object.values(f)[0] } : null;
  const left = Object.keys(o.answers ?? {}).filter((q) => !n.asked.has(q));
  showChoices(n, [...(n.follow ? [n.follow.q] : []), ...left, 'I should go.']);
}

const ANIMAL_TEXT = { purr: 'purr…', bleat: 'mehh!', short_maa: 'maa.', mew: 'mew?', chirp: 'prrp?' };
async function interact() {
  if (talking) return;
  const n = nearest();
  if (!n) return;
  if (n.kind === 'animal') {
    try {
      await ensureSession();
      const r = await api('/api/animal', { animal: n.id, action: 'approach' });
      say(n, `${ANIMAL_TEXT[r.sound] ?? r.sound ?? '…'}  ${r.bubble ? `[${r.bubble}]` : ''}`.trim());
    } catch {
      // Offline: the animal's own sound and picture bubble for how well it knows her.
      const a = OFFLINE.animals?.[n.id];
      n.seen = (n.seen ?? 0) + 1;
      const lv = a ? (n.seen > 3 ? a.friendly : n.seen > 1 ? a.curious : a.wary) : null;
      say(n, lv ? `${ANIMAL_TEXT[lv.sound] ?? lv.sound.replace(/_/g, ' ')}  [${lv.bubble}]` : 'mehh!');
    }
    hush(n, 2500);
    return;
  }
  talking = n;
  talkTurn(n, null);
}

// ---------- loop ----------
const clock = new THREE.Clock();
const tmp = new THREE.Vector3();
function frame() {
  const dt = Math.min(clock.getDelta(), 0.05);
  step(dt);
  updateRain(dt);
  updateWhere(dt);
  updateHood();
  mixer?.update(dt);
  for (const n of npcs) n.mixer?.update(dt);

  // Bubbles and the talk prompt follow heads on screen.
  for (const n of npcs) {
    const el = bubbles.get(n.id);
    const head = n.up.clone().multiplyScalar(groundR(n.up) + n.height + 0.35);
    tmp.copy(head).project(camera);
    const vis = tmp.z < 1;
    if (el) { el.style.left = `${(tmp.x * 0.5 + 0.5) * innerWidth}px`; el.style.top = `${(-tmp.y * 0.5 + 0.5) * innerHeight}px`; el.style.display = vis ? '' : 'none'; }
  }
  const near = !talking && nearest();
  if (near && !bubbles.has(near.id)) {
    if (!prompt) { prompt = document.createElement('div'); prompt.id = 'prompt'; document.body.appendChild(prompt); }
    prompt.textContent = near.kind === 'animal' ? 'E  say hello' : `E  talk to ${near.name}`;
    tmp.copy(near.up).multiplyScalar(groundR(near.up) + near.height + 0.3).project(camera);
    prompt.style.left = `${(tmp.x * 0.5 + 0.5) * innerWidth}px`; prompt.style.top = `${(-tmp.y * 0.5 + 0.5) * innerHeight}px`;
  } else if (prompt) { prompt.remove(); prompt = null; }

  updateFaces(performance.now());
  effect.render(scene, camera);
  requestAnimationFrame(frame);
}

function mulberry(a) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// Debug hook for testing from the console.
window.wgu = { player, surface, R, interact, npcs, placed, plan, stakes, land };

build().then(frame).catch((e) => { document.getElementById('loading').textContent = 'Could not load: ' + e.message; console.error(e); });
