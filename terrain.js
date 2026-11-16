// The planet's landforms, built from world/terrain.json (authored from the world story).
// Every area has its own height and character; they blend smoothly at their borders.
// The river is carved down longitude 0 from the spring to the Mere. Building plots are levelled.
import * as THREE from 'three';

const D = Math.PI / 180;

export function makeTerrain(T) {
  const R = T.radius;
  const dirOf = (lat, lon) => new THREE.Vector3(Math.cos(lat * D) * Math.sin(lon * D), Math.sin(lat * D), Math.cos(lat * D) * Math.cos(lon * D));
  const latOf = (d) => Math.asin(THREE.MathUtils.clamp(d.y, -1, 1)) / D;
  const lonOf = (d) => Math.atan2(d.x, d.z) / D;

  const areas = Object.entries(T.areas).map(([id, a]) => ({
    id, ...a,
    dir: dirOf(a.lat, a.lon),
    reach: 2 * R * Math.sqrt(a.share), // metres: radius of a disc with the area's share of the surface
  }));
  const river = (T.river?.points ?? []).map(([la, lo]) => dirOf(la, lo));
  const plots = []; // { dir, radius, h, cos }
  // For each river stretch, the cosine of (its length + a margin): a cheap "far away" test.
  const riverCos = river.slice(0, -1).map((a, i) => Math.cos(a.angleTo(river[i + 1]) + 20 / R));
  // Heights are asked for the same places again and again (ground mesh, props, camera), so cache them
  // on a 25 cm grid.
  const cache = new Map();
  const keyOf = (d) => `${Math.round(d.x * R * 4)},${Math.round(d.y * R * 4)},${Math.round(d.z * R * 4)}`;

  // Smooth bumpy noise on the sphere (no textures, deterministic).
  function noise(d) {
    const x = d.x * R, y = d.y * R, z = d.z * R;
    return 0.55 * Math.sin(x * 0.11 + 1.3) * Math.cos(z * 0.09 - 0.4)
      + 0.3 * Math.sin(x * 0.23 - z * 0.19 + y * 0.07)
      + 0.15 * Math.sin(x * 0.51 + z * 0.43 - y * 0.3);
  }

  function distM(a, d) {
    if (a.kind === 'ring') return Math.abs(latOf(d) - a.lat) * D * R; // a band round the hill
    return a.dir.angleTo(d) * R;
  }
  function weights(d) {
    let sum = 0;
    const ws = areas.map((a) => { const s = a.reach * 0.62; const w = Math.exp(-((distM(a, d) / s) ** 2)) + 1e-9; sum += w; return w; });
    return { ws, sum };
  }

  // Each area's own idea of the ground height at d.
  function shape(a, d) {
    const dist = distM(a, d), t = dist / a.reach;
    switch (a.kind) {
      case 'dome': return a.h - a.h * 0.45 * Math.min(1, t * t);
      case 'basin': { const k = Math.max(0, 1 - (dist / (a.reach * 0.75)) ** 2); return (a.water ?? a.h) + 0.8 - (a.depth + 0.8) * k; }
      case 'knoll': return a.h + 3 * Math.exp(-((dist / (a.reach * 0.45)) ** 2));
      case 'ridge': { const dLon = Math.abs(((lonOf(d) - a.lon + 540) % 360) - 180) * D * R * Math.cos(latOf(d) * D); return a.h - 9 * Math.min(1, (dLon / a.reach) ** 2); }
      case 'slope': { const k = THREE.MathUtils.clamp((lonOf(d) - a.lon) / ((a.rise_to_lon ?? a.lon + 40) - a.lon), -1, 1); return a.h + (a.rise ?? 4) * k; }
      case 'step': { const k = Math.tanh((latOf(d) - a.lat) * D * R / 2.5); return a.h + (a.step_height / 2) * k; } // the falls: upper town side higher
      case 'terraced': return a.h + 3 * Math.sin((latOf(d) - a.lat) * D * R * 0.08);
      default: return a.h;
    }
  }

  function riverDist(d) {
    let best = 1e9;
    for (let i = 0; i < river.length - 1; i++) {
      const a = river[i], b = river[i + 1];
      if (d.dot(a) < riverCos[i] && d.dot(b) < riverCos[i]) continue; // far from this stretch
      // Distance from d to the great-circle segment a-b, in metres.
      const n = new THREE.Vector3().crossVectors(a, b).normalize();
      const off = Math.asin(THREE.MathUtils.clamp(d.dot(n), -1, 1));
      const p = d.clone().addScaledVector(n, -d.dot(n)).normalize();
      const ab = a.angleTo(b), ap = a.angleTo(p), pb = p.angleTo(b);
      const m = Math.abs(ap + pb - ab) < 1e-4 ? Math.abs(off) : Math.min(a.angleTo(d), b.angleTo(d));
      best = Math.min(best, m * R);
    }
    return best;
  }

  function base(d) {
    const { ws, sum } = weights(d);
    let h = 0, rough = 0, terr = 0, step = 1;
    areas.forEach((a, i) => {
      const w = ws[i] / sum;
      h += w * shape(a, d);
      rough += w * a.rough;
      if (a.kind === 'terraced') { terr += w; step = a.step; }
    });
    // Basins hold their water: inside a basin its own shape wins over the blend with higher neighbours.
    for (const a of areas) {
      if (a.kind !== 'basin') continue;
      const inside = 1 - distM(a, d) / (a.reach * 0.85);
      if (inside > 0) h = THREE.MathUtils.lerp(h, shape(a, d), THREE.MathUtils.smoothstep(inside, 0, 0.45));
    }
    h += noise(d) * rough * 2;
    if (terr > 0.55) { const q = Math.round(h / step) * step; h = THREE.MathUtils.lerp(h, q, Math.min(1, (terr - 0.55) * 3)); }
    const rd = riverDist(d);
    const W = T.river?.width ?? 3, DEP = T.river?.depth ?? 0.8;
    if (rd < W * 2) h -= DEP * Math.max(0, 1 - (rd / (W * 2)) ** 2);
    return { h, river: rd < W ? 1 - rd / W : 0, ws, sum };
  }

  function heightAt(d) {
    const k = keyOf(d);
    const hit = cache.get(k);
    if (hit !== undefined) return hit;
    let { h } = base(d);
    for (const p of plots) {
      if (d.dot(p.dir) < p.cos) continue; // well outside this plot
      const dist = p.dir.angleTo(d) * R;
      if (dist < p.radius + 3) h = THREE.MathUtils.lerp(p.h, h, THREE.MathUtils.smoothstep(dist, p.radius, p.radius + 3));
    }
    if (cache.size > 600000) cache.clear();
    cache.set(k, h);
    return h;
  }

  function areaAt(d) {
    const { ws } = weights(d);
    let bi = 0;
    for (let i = 1; i < ws.length; i++) if (ws[i] > ws[bi]) bi = i;
    return areas[bi];
  }

  const c1 = new THREE.Color(), c2 = new THREE.Color();
  function colourAt(d, out) {
    const { ws, sum, river: wet, h } = base(d);
    out.setRGB(0, 0, 0);
    areas.forEach((a, i) => { c1.set(a.colour ?? '#9fb48e'); out.r += c1.r * ws[i] / sum; out.g += c1.g * ws[i] / sum; out.b += c1.b * ws[i] / sum; });
    if (h < 0.4) out.lerp(c2.set('#8a8b6e'), 0.5); // mud and reeds at the waterline
    if (wet > 0) out.lerp(c2.set('#7c93a8'), Math.min(1, wet * 1.6)); // the river bed reads as water
    return out;
  }

  // Height and colour together, from one blend (the ground mesh needs both for every point).
  function sample(d, out) {
    const b = base(d);
    let h = b.h;
    for (const p of plots) {
      if (d.dot(p.dir) < p.cos) continue;
      const dist = p.dir.angleTo(d) * R;
      if (dist < p.radius + 3) h = THREE.MathUtils.lerp(p.h, h, THREE.MathUtils.smoothstep(dist, p.radius, p.radius + 3));
    }
    out.setRGB(0, 0, 0);
    areas.forEach((a, i) => { c1.set(a.colour ?? '#9fb48e'); out.r += c1.r * b.ws[i] / b.sum; out.g += c1.g * b.ws[i] / b.sum; out.b += c1.b * b.ws[i] / b.sum; });
    if (b.h < 0.4) out.lerp(c2.set('#8a8b6e'), 0.5);
    if (b.river > 0) out.lerp(c2.set('#7c93a8'), Math.min(1, b.river * 1.6));
    cache.set(keyOf(d), h);
    return h;
  }

  // Level a plot for a building: the ground inside `radius` takes the height at its centre.
  // A plot never sits below the Mere: houses on the shore stand on made-up ground or stilts above the water line.
  function addPlot(dir, radius) { plots.push({ dir: dir.clone(), radius, h: Math.max(base(dir).h, 0.45), cos: Math.cos((radius + 3.5) / R) }); cache.clear(); }

  return { R, areas, river, sample, dirOf, latOf, lonOf, heightAt, areaAt, colourAt, addPlot, weights };
}
