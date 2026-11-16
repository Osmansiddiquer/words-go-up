// The dressing plan (world/dressing/*.json) turned into placed things.
// Nothing is scattered at random: every placement has a reason in the plan, and wild growth follows
// the ecology rules (near water, slope, height, shade, spacing, what to avoid).
import * as THREE from 'three';

const UP0 = new THREE.Vector3(0, 1, 0);
const D = Math.PI / 180;

export async function loadDressing(land, R, areaIds, base = '/world/dressing/') {
  const files = await Promise.all(areaIds.map((id) => fetch(`${base}${id}.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null)));
  const rules = await fetch(base + '_rules.json').then((r) => r.json()).catch(() => ({}));
  const areaById = Object.fromEntries(land.areas.map((a) => [a.id, a]));
  const rand = mulberry(20261116);

  // --- frames: e/n metres from an area centre; north toward the Hill; special frames at the poles.
  function frame(id) {
    const a = areaById[id];
    const up = a.dir.clone();
    let n;
    if (up.y > 0.999) n = land.dirOf(0, 180).projectOnPlane(up).normalize();      // the Hill: -n toward lon 0
    else if (up.y < -0.999) n = land.dirOf(0, 0).projectOnPlane(up).normalize();  // the Mere: +n toward lon 0
    else n = UP0.clone().projectOnPlane(up).normalize();
    const e = new THREE.Vector3().crossVectors(n, up);
    return { up, n, e };
  }
  const frames = Object.fromEntries(areaIds.filter((id) => areaById[id]).map((id) => [id, frame(id)]));
  function at(areaId, e, n) {
    const f = frames[areaId] ?? frames[areaIds[0]];
    const dist = Math.hypot(e, n);
    if (dist < 1e-6) return f.up.clone();
    const t = f.e.clone().multiplyScalar(e / dist).addScaledVector(f.n, n / dist);
    return f.up.clone().multiplyScalar(Math.cos(dist / R)).addScaledVector(t, Math.sin(dist / R)).normalize();
  }
  // Facing: degrees clockwise from north, as a tangent at `dir`.
  function facing(dir, yawDeg) {
    let n = UP0.clone().projectOnPlane(dir);
    if (n.lengthSq() < 1e-8) n = new THREE.Vector3(0, 0, 1).projectOnPlane(dir);
    n.normalize();
    const e = new THREE.Vector3().crossVectors(n, dir);
    const y = (yawDeg ?? 0) * D;
    return n.multiplyScalar(Math.cos(y)).addScaledVector(e, Math.sin(y)).normalize();
  }

  // --- lanes
  const lanes = {};
  for (const f of files.filter(Boolean)) {
    for (const l of f.lanes ?? []) {
      const pts = l.points.map(([e, n]) => at(l.area ?? f.area, e, n));
      const centre = pts[Math.floor(pts.length / 2)];
      const span = Math.max(...pts.map((p) => p.angleTo(centre))) * R;
      lanes[l.id] = { ...l, area: f.area, pts, centre, span, cos: Math.cos((span + 4) / R) };
    }
  }
  const LANE_WIDTH = { road: 2.4, street: 2.2, lane: 1.8, track: 1.8, railway: 1.6, boardwalk: 1.4, walkway: 1.3, path: 1.1, stairs: 1.3, bridge: 1.6, ditch: 0.9, channel: 0.9, brook: 1.0, leat: 1.0, drain: 0.7, gutter: 0.5, row: 1.0, wall: 0.6, hedge: 0.8, ferry: 0.3, stakes: 0.3, markers: 0.3 };
  function segDist(d, a, b) {
    const n = new THREE.Vector3().crossVectors(a, b); if (n.lengthSq() < 1e-12) return a.angleTo(d) * R; n.normalize();
    const p = d.clone().addScaledVector(n, -d.dot(n)).normalize();
    const ab = a.angleTo(b);
    if (Math.abs(a.angleTo(p) + p.angleTo(b) - ab) < 1e-5) return Math.abs(Math.asin(THREE.MathUtils.clamp(d.dot(n), -1, 1))) * R;
    return Math.min(a.angleTo(d), b.angleTo(d)) * R;
  }
  function polyDist(d, pts) { let best = 1e9; for (let i = 0; i < pts.length - 1; i++) best = Math.min(best, segDist(d, pts[i], pts[i + 1])); return best; }
  // The lane under a point, if any (for painting the ground and for 'avoid: lane').
  function laneAt(d, extra = 0) {
    let hit = null, best = 1e9;
    for (const l of Object.values(lanes)) {
      if (d.dot(l.centre) < l.cos) continue; // nowhere near this lane
      const w = (LANE_WIDTH[l.kind] ?? 1.2) / 2 + extra;
      const dist = polyDist(d, l.pts);
      if (dist < w && dist < best) { best = dist; hit = l; }
    }
    return hit;
  }
  // Walk a polyline and return evenly spaced points with their tangents, between fractions from..to.
  function along(pts, from = 0, to = 1, every = 5) {
    const segs = []; let total = 0;
    for (let i = 0; i < pts.length - 1; i++) { const L = pts[i].angleTo(pts[i + 1]) * R; segs.push(L); total += L; }
    const out = [];
    for (let s = from * total; s <= to * total + 1e-6; s += Math.max(0.5, every)) {
      let acc = 0, i = 0; while (i < segs.length - 1 && acc + segs[i] < s) { acc += segs[i]; i++; }
      const t = segs[i] ? (s - acc) / segs[i] : 0;
      const a = pts[i], b = pts[i + 1] ?? pts[i];
      const p = a.clone().lerp(b, t).normalize();
      const tan = b.clone().sub(a).projectOnPlane(p); if (tan.lengthSq() < 1e-12) tan.copy(facing(p, 0)); tan.normalize();
      out.push({ p, tan });
    }
    return out;
  }
  function offsetSide(p, tan, side, off) {
    const left = new THREE.Vector3().crossVectors(p, tan).normalize();
    const res = [];
    const mk = (sgn) => p.clone().addScaledVector(left, (sgn * off) / R).normalize();
    if (side === 'left' || side === 'both') res.push({ p: mk(1), tan });
    if (side === 'right' || side === 'both') res.push({ p: mk(-1), tan });
    if (!side || !off) res.push({ p, tan });
    return res;
  }

  // --- water and ground tests for the ecology rules
  const caps = land.areas.filter((a) => a.kind === 'basin' && a.water > 0);
  const waterLevel = (d) => { for (const c of caps) if (c.dir.angleTo(d) * R < c.reach * 0.85) return c.water; return 0; };
  const depthAt = (d) => waterLevel(d) - land.heightAt(d);
  const riverPts = land.river ?? [];
  const riverDist = (d) => (riverPts.length ? polyDist(d, riverPts) : 1e9);
  const tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3();
  function ring(d, r, k = 8) {
    const a1 = new THREE.Vector3().crossVectors(d, Math.abs(d.y) < 0.9 ? UP0 : new THREE.Vector3(1, 0, 0)).normalize();
    const a2 = new THREE.Vector3().crossVectors(d, a1);
    const out = [];
    for (let i = 0; i < k; i++) { const ang = (i / k) * Math.PI * 2; out.push(d.clone().addScaledVector(tmpA.copy(a1).multiplyScalar(Math.cos(ang)).addScaledVector(a2, Math.sin(ang)), r / R).normalize()); }
    return out;
  }
  function nearWater(d, maxM) {
    if (depthAt(d) > 0) return true;
    if (riverDist(d) < maxM + 1.5) return true;
    return ring(d, maxM).some((q) => depthAt(q) > 0) || ring(d, maxM / 2).some((q) => depthAt(q) > 0);
  }
  function slopeDeg(d) {
    const h = land.heightAt(d); let worst = 0;
    for (const q of ring(d, 1, 4)) worst = Math.max(worst, Math.abs(land.heightAt(q) - h));
    return Math.atan(worst) / D;
  }

  // --- plots for buildings, levelled before the ground is built
  const BUILDING = /(house|row|oven|tower|hut|shed|boathouse|mill|kiln|mosque|halt|station|stall|barn|dairy|creamery|cottage|shop|workshop|tank|hall|canteen|turbine|bathhouse|pound|lodge|church|minaret|chapel)/;
  const PLOT_R = (what) => (/brick_row/.test(what) ? 9 : /house_reedbank|house_hesk|mosque|creamery|canteen|works|barn|dairy|station|halt/.test(what) ? 6.5 : /stall/.test(what) ? 1.8 : /oven|tower|hut|shed|kiln/.test(what) ? 3 : 4);

  // --- resolve every placement
  const items = []; // { what, dir, fwd, why, note, owner, area, kind }
  const plots = [];
  const scatters = [];
  for (const f of files.filter(Boolean)) {
    for (const p of f.placements ?? []) {
      const w = p.where ?? {};
      const base = { what: p.what, why: p.why, note: p.note, owner: p.owner, area: f.area, unique: p.unique };
      if (w.at) {
        const dir = at(w.at.area ?? f.area, w.at.e ?? 0, w.at.n ?? 0);
        items.push({ ...base, dir, fwd: facing(dir, w.yaw), kind: 'at' });
        if (BUILDING.test(p.what)) plots.push({ dir, radius: PLOT_R(p.what) });
      } else if (w.cluster) {
        const c = w.cluster, centre = at(c.area ?? f.area, c.e ?? 0, c.n ?? 0);
        for (let i = 0; i < (c.count ?? 3); i++) {
          const ang = rand() * Math.PI * 2, rr = Math.sqrt(rand()) * (c.radius ?? 3);
          const dir = ring(centre, rr, 1)[0].applyAxisAngle(centre, ang).normalize();
          items.push({ ...base, dir, fwd: facing(dir, rand() * 360), kind: 'cluster' });
        }
      } else if (w.along) {
        const [kind, ref] = w.along.split(':');
        let pts = null;
        if (kind === 'lane') pts = lanes[ref]?.pts;
        else if (kind === 'river') pts = riverPts;
        else if (kind === 'shore') pts = null; // handled as a scatter at the waterline below
        else if (kind === 'edge') pts = edgeLine(ref);
        if (!pts) { scatters.push({ ...base, rules: { near_water_max_m: 1.5 }, count: Math.round(((w.to ?? 1) - (w.from ?? 0)) * 20), areaId: ref ?? f.area }); continue; }
        for (const s of along(pts, w.from ?? 0, w.to ?? 1, w.every ?? 6)) {
          for (const q of offsetSide(s.p, s.tan, w.side, w.offset ?? 0)) items.push({ ...base, dir: q.p, fwd: q.tan.clone(), kind: 'along' });
        }
      } else if (w.scatter) {
        scatters.push({ ...base, rules: w.scatter.rules ?? {}, count: w.scatter.count ?? 10, areaId: w.scatter.area ?? f.area });
      }
    }
  }

  function edgeLine(ref) {
    const [A, B] = (ref ?? '').split('/').map((id) => areaById[id]);
    if (!A || !B) return null;
    // Find where the two areas' influence is equal on the line between their centres.
    let lo = 0, hi = 1, mid = 0.5;
    for (let i = 0; i < 20; i++) {
      mid = (lo + hi) / 2; const p = A.dir.clone().lerp(B.dir, mid).normalize();
      const { ws } = land.weights(p); const ia = land.areas.indexOf(A), ib = land.areas.indexOf(B);
      if (ws[ia] > ws[ib]) lo = mid; else hi = mid;
    }
    const p = A.dir.clone().lerp(B.dir, mid).normalize();
    const across = new THREE.Vector3().crossVectors(p, B.dir.clone().sub(A.dir)).normalize();
    const half = Math.min(A.reach, B.reach) * 0.5;
    return [p.clone().addScaledVector(across, -half / R).normalize(), p, p.clone().addScaledVector(across, half / R).normalize()];
  }

  // Scatters: rejection sampling inside the area, keeping the ecology rules.
  const trees = () => items.filter((it) => /^tree_/.test(it.what));
  for (const s of scatters.sort((a, b) => (/fern/.test(a.what) ? 1 : 0) - (/fern/.test(b.what) ? 1 : 0))) {
    const a = areaById[s.areaId] ?? areaById[s.area]; if (!a) continue;
    const r = s.rules ?? {};
    const mine = [];
    for (let tries = 0; tries < s.count * 80 && mine.length < s.count; tries++) {
      const dist = Math.sqrt(rand()) * a.reach * 1.25;
      const dir = ring(a.dir, dist, 1)[0].applyAxisAngle(a.dir, rand() * Math.PI * 2).normalize();
      if (land.areaAt(dir).id !== a.id && !(r.near_water_max_m && dist > a.reach * 0.6)) continue;
      const h = land.heightAt(dir), depth = depthAt(dir);
      if (r.water_depth_max !== undefined) { if (depth > r.water_depth_max) continue; } else if (depth > 0.02) continue;
      if (r.height_min !== undefined && h < r.height_min) continue;
      if (r.height_max !== undefined && h > r.height_max) continue;
      if (r.slope_max_deg !== undefined && slopeDeg(dir) > r.slope_max_deg) continue;
      if (r.near_water_max_m !== undefined && !nearWater(dir, r.near_water_max_m)) continue;
      if (r.near_water_min_m !== undefined && nearWater(dir, r.near_water_min_m)) continue;
      const avoid = r.avoid ?? [];
      if (avoid.includes('lane') && laneAt(dir, 1)) continue;
      if (avoid.includes('plots') && plots.some((p) => p.dir.angleTo(dir) * R < p.radius + 1)) continue;
      if (avoid.includes('water') && depth > -0.1) continue;
      if (r.shade_min !== undefined && !trees().some((t) => t.dir.angleTo(dir) * R < 3.5)) continue;
      const sp = r.spacing_min_m ?? 0.8;
      if (mine.some((m) => m.angleTo(dir) * R < sp)) continue;
      mine.push(dir);
      items.push({ what: s.what, why: s.why, note: s.note, owner: s.owner, area: s.area, dir, fwd: facing(dir, rand() * 360), kind: 'scatter' });
    }
  }

  return { items, plots, lanes, laneAt, at, facing, frames, rules, LANE_WIDTH };
}

function mulberry(a) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
