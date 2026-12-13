// stage.js — solid, breakable city blocks shared by the robot pages (SKYRAID-02, SYLPHIA-01, ...).
// Each building is a grid of blocks ("cells"). Until something hits it, a building is one box.
// On the first hit it is split into cells: hits darken and recess a cell and leave scorch or slash
// marks, a cell at 0 health breaks out as rubble, and cells that lose their support fall with simple
// rigid-body physics, shatter on impact and kick up dust.
import * as THREE from 'three';

// How hard each machine hits buildings. One cell has 40 × √(cell volume in m³) health (about 160 for a 2.6 m block).
// splash: metres around the hit that also take damage (falls off with distance). pierce: cells a bullet goes through.
// cells: most cells one sword swing can hit. debris: how far broken pieces are thrown.
export const POWER = {
  SYLPHIA: { bullet: { dmg: 11, splash: 0, pierce: 0 }, slash: { dmg: 42, cells: 3, splash: 0 }, debris: 0.85 },
  SKYRAID: { bullet: { dmg: 16, splash: 0, pierce: 0 }, slash: { dmg: 60, cells: 3, splash: 0 }, debris: 1.0 },
  // a heavy machine later on, for breaking through walls
  HEAVY:   { bullet: { dmg: 70, splash: 2.4, pierce: 1 }, slash: { dmg: 260, cells: 8, splash: 3.0 }, debris: 1.7 },
};

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const BLOCK = 192, NBLOCK = 24;           // cells per split building, split buildings at once
const DEBRIS = 420, DUST = 300, SCARS = 320, GASHES = 90;

export function createStage(scene) {
  const api = { shake: 0, fx: { sparks: null }, stats: { hits: 0, cells: 0, collapses: 0 } };
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const PAL = ['#7d8fae', '#90a3c0', '#5f7193', '#a9b7cc', '#6c7f9f'];
  const DARK = new THREE.Color('#2a303c'), SOOT = new THREE.Color('#3b3a3a');

  // ------------------------------------------------------------------ layout
  const BLD = [], HASH = 24, hash = new Map();
  function addB(x, z, w, h, d, rot, color) {
    const nx = clamp(Math.round(w / 2.6), 2, 4), nz = clamp(Math.round(d / 2.6), 2, 4);
    const ny = clamp(Math.round(h / 2.7), 1, Math.floor(BLOCK / (nx * nz)));
    const b = {
      id: BLD.length, cx: x, cz: z, w, h, d, hw: w / 2, hd: d / 2, rot, c: Math.cos(rot), s: Math.sin(rot),
      q: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rot), col: new THREE.Color(color),
      nx, ny, nz, sx: w / nx, sy: h / ny, sz: d / nz, n: nx * ny * nz, rad: Math.hypot(w, d) / 2,
      alive: null, hp: null, inset: null, base: -1, block: -1, left: 0, gone: false, dmg: 0
    };
    b.hpMax = 40 * Math.sqrt(b.sx * b.sy * b.sz);
    BLD.push(b);
    for (let i = Math.floor((x - b.rad) / HASH); i <= Math.floor((x + b.rad) / HASH); i++)
      for (let k = Math.floor((z - b.rad) / HASH); k <= Math.floor((z + b.rad) / HASH); k++) {
        const key = i * 4096 + k; let a = hash.get(key); if (!a) hash.set(key, a = []); a.push(b);
      }
    return b;
  }
  // the original 110 towers (same seed and order as before, so the city looks the same)
  for (let i = 0; i < 110; i++) {
    const a = rnd() * Math.PI * 2, r = 45 + rnd() * 260, w = 4 + rnd() * 9, h = 6 + rnd() ** 2 * 55;
    const d = w * (0.6 + rnd() * 0.8), rot = rnd() * 3;
    addB(Math.cos(a) * r, Math.sin(a) * r, w, h, d, rot, PAL[i % PAL.length]);
  }
  // a few smaller blocks and low platforms near the start, to climb on and break
  {
    const tgt = []; for (let i = 0; i < 10; i++) { const a = i / 10 * Math.PI * 2 + 0.4, r = 13 + (i % 3) * 9; tgt.push([Math.cos(a) * r, Math.sin(a) * r]); }
    let made = 0;
    for (let tries = 0; tries < 400 && made < 12; tries++) {
      const low = made < 4, a = rnd() * Math.PI * 2, r = (low ? 20 : 30) + rnd() * 16;
      const w = low ? 5 + rnd() * 3 : 4 + rnd() * 4, h = low ? 1.1 + rnd() * 0.4 : 4 + rnd() * 12, d = w * (0.7 + rnd() * 0.6), rot = rnd() * 3;
      const x = Math.cos(a) * r, z = Math.sin(a) * r, rad = Math.hypot(w, d) / 2;
      if (Math.hypot(x, z) - rad < 7) continue;
      if (BLD.some(o => Math.hypot(o.cx - x, o.cz - z) < o.rad + rad + 1.5)) continue;
      if (tgt.some(([tx, tz]) => Math.hypot(tx - x, tz - z) < rad + 2.2)) continue;
      addB(x, z, w, h, d, rot, PAL[(made + 2) % PAL.length]); made++;
    }
  }

  const mat = new THREE.MeshStandardMaterial({ roughness: .8, metalness: .1 });
  const box = new THREE.BoxGeometry(1, 1, 1);
  const M = new THREE.Matrix4(), V = new THREE.Vector3(), V2 = new THREE.Vector3(), Sc = new THREE.Vector3(), Q = new THREE.Quaternion();
  const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);

  const whole = new THREE.InstancedMesh(box, mat, BLD.length);
  whole.frustumCulled = false; scene.add(whole);
  function setWhole(b, show) {
    if (show) whole.setMatrixAt(b.id, M.compose(V.set(b.cx, b.h / 2, b.cz), b.q, Sc.set(b.w, b.h, b.d)));
    else whole.setMatrixAt(b.id, ZERO);
    whole.instanceMatrix.needsUpdate = true;
  }
  for (const b of BLD) { setWhole(b, true); whole.setColorAt(b.id, b.col); }

  const cells = new THREE.InstancedMesh(box, mat, BLOCK * NBLOCK);
  cells.frustumCulled = false; scene.add(cells);
  for (let i = 0; i < BLOCK * NBLOCK; i++) { cells.setMatrixAt(i, ZERO); cells.setColorAt(i, DARK); }
  cells.count = 0;
  const freeBlocks = []; for (let i = NBLOCK - 1; i >= 0; i--) freeBlocks.push(i);
  const split = new Set();
  let dirtyLo = 1e9, dirtyHi = -1, cdLo = 1e9, cdHi = -1;
  const markM = i => { if (i < dirtyLo) dirtyLo = i; if (i > dirtyHi) dirtyHi = i; };
  const markC = i => { if (i < cdLo) cdLo = i; if (i > cdHi) cdHi = i; };

  // ------------------------------------------------------------------ geometry helpers
  const cellIJK = (b, ci) => { const i = ci % b.nx, r = (ci - i) / b.nx, k = r % b.nz, j = (r - k) / b.nz; return [i, j, k]; };
  const cellIdx = (b, i, j, k) => (j * b.nz + k) * b.nx + i;
  function cellCenterLocal(b, ci, out) {
    const [i, j, k] = cellIJK(b, ci);
    return out.set(-b.hw + (i + .5) * b.sx, (j + .5) * b.sy, -b.hd + (k + .5) * b.sz);
  }
  function localToWorld(b, l, out) { return out.set(b.cx + b.c * l.x + b.s * l.z, l.y, b.cz - b.s * l.x + b.c * l.z); }
  function dirToWorld(b, x, y, z, out) { return out.set(b.c * x + b.s * z, y, -b.s * x + b.c * z); }

  function writeCell(b, ci) {
    const idx = b.base + ci;
    if (!b.alive[ci]) { cells.setMatrixAt(idx, ZERO); markM(idx); return; }
    cellCenterLocal(b, ci, V2); Sc.set(b.sx, b.sy, b.sz);
    const ins = b.inset[ci];
    if (ins) {   // a badly hurt block sinks back a little on the side that was hit, so the face looks chipped
      const ax = (ins - 1) >> 1, sg = (ins - 1) & 1 ? 1 : -1, key = ax === 0 ? 'x' : ax === 1 ? 'y' : 'z';
      const sz = ax === 0 ? b.sx : ax === 1 ? b.sy : b.sz;
      Sc[key] *= 0.84; V2[key] -= sg * sz * 0.08;
      for (const o of ['x', 'y', 'z']) if (o !== key) Sc[o] *= 0.965;
    }
    cells.setMatrixAt(idx, M.compose(localToWorld(b, V2, V), b.q, Sc)); markM(idx);
  }
  const tmpC = new THREE.Color();
  function colorCell(b, ci) {
    const f = 1 - clamp(b.hp[ci] / b.hpMax, 0, 1);
    tmpC.copy(b.col).lerp(DARK, f * 0.6); cells.setColorAt(b.base + ci, tmpC); markC(b.base + ci);
  }

  let focusX = 0, focusZ = 0;
  function splitBuilding(b) {
    if (b.alive) return true;
    if (!freeBlocks.length) {   // reuse the slot of the split building farthest from the player (it goes back to whole)
      let far = null, fd = -1;
      for (const o of split) { const dd = Math.hypot(o.cx - focusX, o.cz - focusZ); if (dd > fd) { fd = dd; far = o; } }
      if (!far || fd < 60) return false;
      mend(far);
    }
    const blk = freeBlocks.pop();
    b.block = blk; b.base = blk * BLOCK; b.left = b.n;
    b.alive = new Uint8Array(b.n).fill(1); b.hp = new Float32Array(b.n).fill(b.hpMax); b.inset = new Uint8Array(b.n);
    for (let ci = 0; ci < b.n; ci++) { writeCell(b, ci); cells.setColorAt(b.base + ci, b.col); markC(b.base + ci); }
    cells.count = Math.max(cells.count, (blk + 1) * BLOCK);
    setWhole(b, false); split.add(b);
    return true;
  }
  function releaseBlock(b) {
    for (let ci = 0; ci < BLOCK; ci++) { cells.setMatrixAt(b.base + ci, ZERO); markM(b.base + ci); }
    freeBlocks.push(b.block); split.delete(b); b.block = b.base = -1;
  }
  function mend(b) {   // back to one whole box (only for far-away buildings when every slot is in use)
    releaseBlock(b); removeMarks(b, -1);
    b.alive = b.hp = b.inset = null; b.gone = false; b.dmg = 0; setWhole(b, true);
  }

  // ------------------------------------------------------------------ queries
  let stamp = 0; const seen = new Uint32Array(4096), out = [];
  function query(x0, z0, x1, z1) {
    out.length = 0; stamp++;
    const i0 = Math.floor(Math.min(x0, x1) / HASH), i1 = Math.floor(Math.max(x0, x1) / HASH);
    const k0 = Math.floor(Math.min(z0, z1) / HASH), k1 = Math.floor(Math.max(z0, z1) / HASH);
    for (let i = i0; i <= i1; i++) for (let k = k0; k <= k1; k++) {
      const a = hash.get(i * 4096 + k); if (!a) continue;
      for (const b of a) if (seen[b.id] !== stamp) { seen[b.id] = stamp; if (!b.gone) out.push(b); }
    }
    return out;
  }

  // Ray against all buildings. dir need not be unit length: the hit is at origin + dir * t, t <= maxT.
  // skipInside: ignore a block the ray starts in (for the camera).
  const H = { b: null, ci: 0, t: 0, ax: 0, sg: 0, p: new THREE.Vector3(), n: new THREE.Vector3() };
  function rayCast(o, dir, maxT, skipInside) {
    let best = null, bestT = maxT, bAx = 0, bSg = 0, bCi = 0;
    const list = query(o.x, o.z, o.x + dir.x * maxT, o.z + dir.z * maxT);
    for (const b of list) {
      const rx = o.x - b.cx, rz = o.z - b.cz;
      const lo = [b.c * rx - b.s * rz, o.y, b.s * rx + b.c * rz];
      const ld = [b.c * dir.x - b.s * dir.z, dir.y, b.s * dir.x + b.c * dir.z];
      const mn = [-b.hw, 0, -b.hd], mx = [b.hw, b.h, b.hd];
      let t0 = -Infinity, t1 = Infinity, ax = -1, miss = false;
      for (let a = 0; a < 3; a++) {
        if (Math.abs(ld[a]) < 1e-9) { if (lo[a] < mn[a] || lo[a] > mx[a]) { miss = true; break; } continue; }
        let ta = (mn[a] - lo[a]) / ld[a], tb = (mx[a] - lo[a]) / ld[a];
        if (ta > tb) { const t = ta; ta = tb; tb = t; }
        if (ta > t0) { t0 = ta; ax = a; }
        if (tb < t1) t1 = tb;
      }
      if (miss || t0 > t1 || t1 < 0 || t0 > bestT) continue;
      if (!b.alive) {
        if (t0 < 0) { if (skipInside) continue; t0 = 0; ax = -1; }
        const t = t0, px = lo[0] + ld[0] * t, py = lo[1] + ld[1] * t, pz = lo[2] + ld[2] * t;
        const i = clamp(Math.floor((px + b.hw) / b.sx), 0, b.nx - 1), j = clamp(Math.floor(py / b.sy), 0, b.ny - 1), k = clamp(Math.floor((pz + b.hd) / b.sz), 0, b.nz - 1);
        if (ax < 0) { ax = Math.abs(ld[0]) > Math.abs(ld[2]) ? (Math.abs(ld[0]) > Math.abs(ld[1]) ? 0 : 1) : (Math.abs(ld[2]) > Math.abs(ld[1]) ? 2 : 1); }
        best = b; bestT = t; bAx = ax; bSg = ld[ax] > 0 ? -1 : 1; bCi = cellIdx(b, i, j, k);
        continue;
      }
      // split building: walk the cells along the ray
      const inside = t0 < 0;
      let t = Math.max(t0, 0);
      const px = lo[0] + ld[0] * (t + 1e-6), py = lo[1] + ld[1] * (t + 1e-6), pz = lo[2] + ld[2] * (t + 1e-6);
      let i = clamp(Math.floor((px + b.hw) / b.sx), 0, b.nx - 1), j = clamp(Math.floor(py / b.sy), 0, b.ny - 1), k = clamp(Math.floor((pz + b.hd) / b.sz), 0, b.nz - 1);
      const st = [ld[0] > 0 ? 1 : -1, ld[1] > 0 ? 1 : -1, ld[2] > 0 ? 1 : -1];
      const cs = [b.sx, b.sy, b.sz], base = [-b.hw, 0, -b.hd];
      const tM = [0, 0, 0], tD = [0, 0, 0], idx = [i, j, k];
      for (let a = 0; a < 3; a++) {
        if (Math.abs(ld[a]) < 1e-9) { tM[a] = Infinity; tD[a] = Infinity; continue; }
        tM[a] = (base[a] + (idx[a] + (ld[a] > 0 ? 1 : 0)) * cs[a] - lo[a]) / ld[a];
        tD[a] = cs[a] / Math.abs(ld[a]);
      }
      let lastAx = inside ? -1 : ax, first = true;
      const tEnd = Math.min(t1, bestT), lim = [b.nx, b.ny, b.nz];
      for (let guard = 0; guard < 64; guard++) {
        const ci = cellIdx(b, idx[0], idx[1], idx[2]);
        if (b.alive[ci] && !(first && inside && skipInside)) {
          let a = lastAx;
          if (a < 0) a = Math.abs(ld[0]) > Math.abs(ld[2]) ? (Math.abs(ld[0]) > Math.abs(ld[1]) ? 0 : 1) : (Math.abs(ld[2]) > Math.abs(ld[1]) ? 2 : 1);
          best = b; bestT = t; bAx = a; bSg = ld[a] > 0 ? -1 : 1; bCi = ci; break;
        }
        first = false;
        const a = tM[0] < tM[1] ? (tM[0] < tM[2] ? 0 : 2) : (tM[1] < tM[2] ? 1 : 2);
        t = tM[a]; if (t > tEnd) break;
        idx[a] += st[a]; tM[a] += tD[a]; lastAx = a;
        if (idx[a] < 0 || idx[a] >= lim[a]) break;
      }
    }
    if (!best) return null;
    H.b = best; H.t = bestT; H.ci = bCi; H.ax = bAx; H.sg = bSg;
    H.p.copy(o).addScaledVector(dir, bestT);
    dirToWorld(best, bAx === 0 ? bSg : 0, bAx === 1 ? bSg : 0, bAx === 2 ? bSg : 0, H.n);
    return H;
  }

  // Solid bodies: push an upright box-shaped body (feet at pos.y, half-width r, height h) out of buildings.
  // stepH: ledges this low are stepped onto instead of blocking. Returns top (roof height stood on) or null.
  const R = { top: null, wall: false, ceil: false };
  function collideActor(pos, vel, r, h, stepH) {
    R.top = null; R.wall = false; R.ceil = false;
    for (let pass = 0; pass < 2; pass++) {
      const list = query(pos.x - r, pos.z - r, pos.x + r, pos.z + r);
      for (const b of list) {
        if (pos.y >= b.h || pos.y + h <= 0) continue;
        let lx = b.c * (pos.x - b.cx) - b.s * (pos.z - b.cz), lz = b.s * (pos.x - b.cx) + b.c * (pos.z - b.cz);
        if (lx - r >= b.hw || lx + r <= -b.hw || lz - r >= b.hd || lz + r <= -b.hd) continue;
        const one = (x0, x1, y0, y1, z0, z1) => {
          const pxN = (lx + r) - x0, pxP = x1 - (lx - r), pzN = (lz + r) - z0, pzP = z1 - (lz - r);
          const up = y1 - pos.y, dn = (pos.y + h) - y0;
          if (pxN <= 0 || pxP <= 0 || pzN <= 0 || pzP <= 0 || up <= 0 || dn <= 0) return;
          const px = pxN < pxP ? -pxN : pxP, pz = pzN < pzP ? -pzN : pzP;
          const m = Math.min(Math.abs(px), Math.abs(pz), up, dn);
          if ((up <= stepH && vel.y <= 1.0) || m === up) {
            pos.y += up; if (vel.y < 0) vel.y = 0; R.top = R.top === null ? pos.y : Math.max(R.top, pos.y);
          } else if (m === dn) {
            pos.y -= dn; if (vel.y > 0) vel.y = 0; R.ceil = true;
          } else {
            const onX = Math.abs(px) <= Math.abs(pz);
            const nx = onX ? Math.sign(px) : 0, nz = onX ? 0 : Math.sign(pz), d = onX ? px : pz;
            const wx = b.c * nx + b.s * nz, wz = -b.s * nx + b.c * nz;
            pos.x += wx * Math.abs(d); pos.z += wz * Math.abs(d);
            if (onX) lx += px; else lz += pz;
            const vn = vel.x * wx + vel.z * wz; if (vn < 0) { vel.x -= wx * vn; vel.z -= wz * vn; }
            R.wall = true;
          }
        };
        if (!b.alive) { one(-b.hw, b.hw, 0, b.h, -b.hd, b.hd); continue; }
        const i0 = clamp(Math.floor((lx - r + b.hw) / b.sx), 0, b.nx - 1), i1 = clamp(Math.floor((lx + r + b.hw) / b.sx), 0, b.nx - 1);
        const k0 = clamp(Math.floor((lz - r + b.hd) / b.sz), 0, b.nz - 1), k1 = clamp(Math.floor((lz + r + b.hd) / b.sz), 0, b.nz - 1);
        const j0 = clamp(Math.floor(pos.y / b.sy), 0, b.ny - 1), j1 = clamp(Math.floor((pos.y + h) / b.sy), 0, b.ny - 1);
        for (let j = j0; j <= j1; j++) for (let k = k0; k <= k1; k++) for (let i = i0; i <= i1; i++) {
          if (!b.alive[cellIdx(b, i, j, k)]) continue;
          one(-b.hw + i * b.sx, -b.hw + (i + 1) * b.sx, j * b.sy, (j + 1) * b.sy, -b.hd + k * b.sz, -b.hd + (k + 1) * b.sz);
        }
      }
    }
    return R;
  }

  // Highest roof (or block top) under a body's footprint, between pos.y - drop and pos.y + 0.06. null if none.
  function support(pos, r, drop) {
    let top = null; const rr = r * 0.7, lo = pos.y - drop, hi = pos.y + 0.06;
    for (const b of query(pos.x - rr, pos.z - rr, pos.x + rr, pos.z + rr)) {
      if (b.h < lo) continue;
      const lx = b.c * (pos.x - b.cx) - b.s * (pos.z - b.cz), lz = b.s * (pos.x - b.cx) + b.c * (pos.z - b.cz);
      if (lx - rr >= b.hw || lx + rr <= -b.hw || lz - rr >= b.hd || lz + rr <= -b.hd) continue;
      if (!b.alive) { if (b.h <= hi && (top === null || b.h > top)) top = b.h; continue; }
      const i0 = clamp(Math.floor((lx - rr + b.hw) / b.sx), 0, b.nx - 1), i1 = clamp(Math.floor((lx + rr + b.hw) / b.sx), 0, b.nx - 1);
      const k0 = clamp(Math.floor((lz - rr + b.hd) / b.sz), 0, b.nz - 1), k1 = clamp(Math.floor((lz + rr + b.hd) / b.sz), 0, b.nz - 1);
      for (let k = k0; k <= k1; k++) for (let i = i0; i <= i1; i++) for (let j = b.ny - 1; j >= 0; j--) {
        const t = (j + 1) * b.sy; if (t < lo) break; if (t > hi || !b.alive[cellIdx(b, i, j, k)]) continue;
        if (top === null || t > top) top = t; break;
      }
    }
    return top;
  }
  // Height of whatever is under the point (x, z) at or below y (0 = the ground).
  function heightBelow(x, y, z) {
    let top = 0;
    for (const b of query(x, z, x, z)) {
      const lx = b.c * (x - b.cx) - b.s * (z - b.cz), lz = b.s * (x - b.cx) + b.c * (z - b.cz);
      if (Math.abs(lx) >= b.hw || Math.abs(lz) >= b.hd) continue;
      if (!b.alive) { if (b.h <= y + 0.05 && b.h > top) top = b.h; continue; }
      const i = clamp(Math.floor((lx + b.hw) / b.sx), 0, b.nx - 1), k = clamp(Math.floor((lz + b.hd) / b.sz), 0, b.nz - 1);
      for (let j = b.ny - 1; j >= 0; j--) {
        const t = (j + 1) * b.sy; if (t > y + 0.05 || !b.alive[cellIdx(b, i, j, k)]) continue;
        if (t > top) top = t; break;
      }
    }
    return top;
  }
  // Is the point inside a solid block? Returns that block's top and sets T.b / T.ci, or null.
  const T = { b: null, ci: -1 };
  function solidAt(x, y, z) {
    if (y <= 0) return null;
    for (const b of query(x, z, x, z)) {
      if (y >= b.h) continue;
      const lx = b.c * (x - b.cx) - b.s * (z - b.cz), lz = b.s * (x - b.cx) + b.c * (z - b.cz);
      if (Math.abs(lx) >= b.hw || Math.abs(lz) >= b.hd) continue;
      const i = clamp(Math.floor((lx + b.hw) / b.sx), 0, b.nx - 1), j = clamp(Math.floor(y / b.sy), 0, b.ny - 1), k = clamp(Math.floor((lz + b.hd) / b.sz), 0, b.nz - 1);
      const ci = cellIdx(b, i, j, k);
      if (b.alive && !b.alive[ci]) continue;
      T.b = b; T.ci = ci; return b.alive ? (j + 1) * b.sy : b.h;
    }
    return null;
  }

  // ------------------------------------------------------------------ textures
  function canvasTex(size, draw) {
    const c = document.createElement('canvas'); c.width = c.height = size;
    draw(c.getContext('2d'), size); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
  }
  let s2 = 3; const r2 = () => ((s2 = (s2 * 16807) % 2147483647) / 2147483647);
  const scarTex = canvasTex(128, (g, s) => {
    const c = s / 2;
    let gr = g.createRadialGradient(c, c, 0, c, c, c);
    gr.addColorStop(0, 'rgba(14,12,12,.95)'); gr.addColorStop(.28, 'rgba(30,28,30,.85)'); gr.addColorStop(.55, 'rgba(45,42,45,.35)'); gr.addColorStop(1, 'rgba(45,42,45,0)');
    g.fillStyle = gr; g.fillRect(0, 0, s, s);
    g.strokeStyle = 'rgba(15,14,16,.85)'; g.lineCap = 'round';
    for (let i = 0; i < 9; i++) {   // cracks
      let a = r2() * Math.PI * 2, x = c, y = c, L = s * (0.18 + r2() * 0.28);
      g.lineWidth = 2.6; g.beginPath(); g.moveTo(x, y);
      for (let q = 0; q < 4; q++) { a += (r2() - .5) * .9; x += Math.cos(a) * L / 4; y += Math.sin(a) * L / 4; g.lineTo(x, y); g.lineWidth = 2.6 - q * .5; }
      g.stroke();
    }
    gr = g.createRadialGradient(c, c, 0, c, c, s * .12);
    gr.addColorStop(0, 'rgba(255,170,80,.55)'); gr.addColorStop(1, 'rgba(255,120,40,0)');
    g.fillStyle = gr; g.fillRect(0, 0, s, s);
  });
  const gashTex = canvasTex(128, (g, s) => {
    const gr = g.createLinearGradient(0, 0, 0, s);
    gr.addColorStop(0, 'rgba(20,20,24,0)'); gr.addColorStop(.36, 'rgba(20,20,24,.55)'); gr.addColorStop(.47, 'rgba(10,10,12,.95)');
    gr.addColorStop(.5, 'rgba(150,235,255,.85)'); gr.addColorStop(.53, 'rgba(10,10,12,.95)'); gr.addColorStop(.64, 'rgba(20,20,24,.55)'); gr.addColorStop(1, 'rgba(20,20,24,0)');
    g.fillStyle = gr; g.fillRect(0, 0, s, s);
    g.globalCompositeOperation = 'destination-in';   // taper both ends
    const e = g.createLinearGradient(0, 0, s, 0);
    e.addColorStop(0, 'rgba(0,0,0,0)'); e.addColorStop(.18, 'rgba(0,0,0,1)'); e.addColorStop(.82, 'rgba(0,0,0,1)'); e.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = e; g.fillRect(0, 0, s, s);
  });
  const puffTex = canvasTex(64, (g, s) => {
    const gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    gr.addColorStop(0, 'rgba(255,255,255,.9)'); gr.addColorStop(.5, 'rgba(255,255,255,.45)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, s, s);
  });

  // ------------------------------------------------------------------ marks (bullet scorches and sword gashes)
  const plane = new THREE.PlaneGeometry(1, 1);
  function markPool(tex, N) {
    const m = new THREE.InstancedMesh(plane, new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }), N);
    m.frustumCulled = false; m.renderOrder = 2; for (let i = 0; i < N; i++) m.setMatrixAt(i, ZERO); scene.add(m);
    return { m, N, k: 0, b: new Int16Array(N).fill(-1), ci: new Int16Array(N), dirty: false };
  }
  const scars = markPool(scarTex, SCARS), gashes = markPool(gashTex, GASHES);
  const MB = new THREE.Matrix4(), tA = new THREE.Vector3(), tB = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
  function addMark(P, h, size, len, along) {
    const i = P.k; P.k = (P.k + 1) % P.N;
    const n = h.n;
    if (along && Math.abs(along.dot(n)) < 0.98) tA.copy(along).addScaledVector(n, -along.dot(n)).normalize();
    else { tA.set(r2() - .5, r2() - .5, r2() - .5).addScaledVector(n, 0); tA.addScaledVector(n, -tA.dot(n)).normalize(); if (tA.lengthSq() < 0.5) tA.set(1, 0, 0).cross(n).normalize(); }
    tB.crossVectors(n, tA);
    MB.makeBasis(tA, tB, n); Q.setFromRotationMatrix(MB);
    V.copy(h.p).addScaledVector(n, 0.02 + (i % 7) * 0.002);
    P.m.setMatrixAt(i, M.compose(V, Q, Sc.set(len, size, 1)));
    P.b[i] = h.b.id; P.ci[i] = h.ci; P.dirty = true;
  }
  function removeMarks(b, ci) {
    for (const P of [scars, gashes]) for (let i = 0; i < P.N; i++)
      if (P.b[i] === b.id && (ci < 0 || P.ci[i] === ci)) { P.b[i] = -1; P.m.setMatrixAt(i, ZERO); P.dirty = true; }
  }

  // ------------------------------------------------------------------ debris (rigid bodies)
  const dmat = new THREE.MeshStandardMaterial({ roughness: .9, metalness: .05 });
  const deb = new THREE.InstancedMesh(box, dmat, DEBRIS);
  deb.frustumCulled = false; scene.add(deb);
  const D = [];
  for (let i = 0; i < DEBRIS; i++) {
    deb.setMatrixAt(i, ZERO); deb.setColorAt(i, DARK);
    D.push({ on: false, p: new THREE.Vector3(), v: new THREE.Vector3(), q: new THREE.Quaternion(), w: new THREE.Vector3(), s: new THREE.Vector3(), rh: 0, big: false, age: 0, life: 0, rest: false, born: 0 });
  }
  let clock = 0, active = 0;
  function allocDebris(big) {
    for (let i = 0; i < DEBRIS; i++) if (!D[i].on) return i;
    let best = -1, bb = 1e9;   // all busy: take the oldest small piece that has come to rest
    for (let i = 0; i < DEBRIS; i++) { const d = D[i]; if (!d.big && (d.rest || big) && d.born < bb) { bb = d.born; best = i; } }
    return best;
  }
  function spawnDebris(p, sx, sy, sz, v, w, color, big, life) {
    const i = allocDebris(big); if (i < 0) return null;
    const d = D[i]; if (!d.on) active++;
    d.on = true; d.p.copy(p); d.v.copy(v); d.w.copy(w); d.s.set(sx, sy, sz); d.big = big; d.age = 0; d.life = life; d.rest = false; d.born = clock;
    d.rh = Math.min(sx, sy, sz) * 0.5 * 1.05;
    d.q.setFromEuler(new THREE.Euler(r2() * 6, r2() * 6, r2() * 6));
    if (big) d.q.identity();
    deb.setColorAt(i, color); deb.instanceColor.needsUpdate = true;
    return d;
  }
  function killDebris(i) { D[i].on = false; active--; deb.setMatrixAt(i, ZERO); }
  const rv = new THREE.Vector3(), rw = new THREE.Vector3(), rc = new THREE.Color();
  function chips(p, n, count, size, speed, color) {
    for (let j = 0; j < count; j++) {
      rv.set(r2() - .5, r2() * .8, r2() - .5).multiplyScalar(speed).addScaledVector(n, speed * (0.6 + r2() * 0.8));
      rw.set(r2() - .5, r2() - .5, r2() - .5).multiplyScalar(14);
      const s = size * (0.6 + r2() * 0.8);
      rc.copy(color).lerp(DARK, 0.2 + r2() * 0.3);
      spawnDebris(p, s, s * (0.5 + r2() * 0.6), s * (0.6 + r2() * 0.6), rv, rw, rc, false, 6 + r2() * 5);
    }
  }
  function shatter(i, landedOn) {
    const d = D[i]; killDebris(i);
    const vol = d.s.x * d.s.y * d.s.z, n = vol > 20 ? 4 : 3;
    rc.set('#000'); deb.getColorAt(i, rc);
    for (let j = 0; j < n; j++) {
      rv.set(r2() - .5, 0, r2() - .5).normalize().multiplyScalar(2 + r2() * 3).add(tA.copy(d.v).multiplyScalar(0.12)); rv.y = 1.5 + r2() * 3;
      rw.set(r2() - .5, r2() - .5, r2() - .5).multiplyScalar(7);
      V.set((r2() - .5) * d.s.x * .5, (r2() - .2) * d.s.y * .4, (r2() - .5) * d.s.z * .5).add(d.p);
      spawnDebris(V, d.s.x * (0.42 + r2() * .2), d.s.y * (0.38 + r2() * .2), d.s.z * (0.42 + r2() * .2), rv, rw, rc, false, 9 + r2() * 6);
    }
    const sz = Math.cbrt(vol);
    for (let j = 0; j < 4; j++) dust(V.set(d.p.x + (r2() - .5) * sz, d.p.y - d.rh * .5, d.p.z + (r2() - .5) * sz), sz * (1.1 + r2()), 2.4 + r2(), 1.2);
    const far = Math.hypot(d.p.x - focusX, d.p.z - focusZ);
    api.shake = Math.min(1, api.shake + Math.min(0.35, vol * 0.012) / (1 + far / 18));
    if (landedOn) hurtCell(landedOn.b, landedOn.ci, 18 * Math.sqrt(vol), null, 0, 1);
  }

  // ------------------------------------------------------------------ dust (soft puffs, normal blending)
  const dpos = new Float32Array(DUST * 3), dsize = new Float32Array(DUST), dalpha = new Float32Array(DUST), DP = [];
  for (let i = 0; i < DUST; i++) DP.push({ life: 0, max: 1, s0: 1, s1: 2, v: new THREE.Vector3(), a: 0.5 });
  const dgeo = new THREE.BufferGeometry();
  dgeo.setAttribute('position', new THREE.BufferAttribute(dpos, 3).setUsage(THREE.DynamicDrawUsage));
  dgeo.setAttribute('aSize', new THREE.BufferAttribute(dsize, 1).setUsage(THREE.DynamicDrawUsage));
  dgeo.setAttribute('aAlpha', new THREE.BufferAttribute(dalpha, 1).setUsage(THREE.DynamicDrawUsage));
  const dmatP = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { map: { value: puffTex }, uScale: { value: 400 }, uCol: { value: new THREE.Color(0.72, 0.70, 0.66) } },
    vertexShader: 'attribute float aSize;attribute float aAlpha;uniform float uScale;varying float vA;void main(){vec4 mv=modelViewMatrix*vec4(position,1.);gl_PointSize=min(aSize*uScale/max(.1,-mv.z),260.);vA=aAlpha;gl_Position=projectionMatrix*mv;}',
    fragmentShader: 'uniform sampler2D map;uniform vec3 uCol;varying float vA;void main(){float a=texture2D(map,gl_PointCoord).a*vA;if(a<.01)discard;gl_FragColor=vec4(uCol,a);}'
  });
  const dpts = new THREE.Points(dgeo, dmatP); dpts.frustumCulled = false; dpts.renderOrder = 3; scene.add(dpts);
  let dk = 0, dustOn = 0;
  function dust(p, size, life, rise) {
    const q = DP[dk], i = dk; dk = (dk + 1) % DUST;
    q.life = q.max = life * (0.7 + r2() * 0.6); q.s0 = size * 0.6; q.s1 = size * (1.8 + r2()); q.a = 0.45 + r2() * 0.2;
    q.v.set((r2() - .5) * 1.2, rise * (0.4 + r2() * 0.6), (r2() - .5) * 1.2);
    dpos[i * 3] = p.x; dpos[i * 3 + 1] = p.y; dpos[i * 3 + 2] = p.z; dustOn = 3;
  }

  // ------------------------------------------------------------------ damage
  function breakCell(b, ci, imp, power) {
    b.alive[ci] = 0; b.left--; writeCell(b, ci); removeMarks(b, ci);
    api.stats.cells++;
    cellCenterLocal(b, ci, V2); localToWorld(b, V2, V);
    const cmin = Math.min(b.sx, b.sy, b.sz), c = rc.copy(b.col).lerp(DARK, 0.4), pw = power || 1;
    const p0 = V.clone();
    for (let j = 0; j < 2; j++) {   // two big lumps
      rv.copy(imp || UP).multiplyScalar((2 + r2() * 2.5) * pw); rv.y += 1.5 + r2() * 2;
      rw.set(r2() - .5, r2() - .5, r2() - .5).multiplyScalar(4 * pw);
      V.copy(p0).add(tB.set((r2() - .5) * b.sx * .4, (r2() - .5) * b.sy * .4, (r2() - .5) * b.sz * .4));
      spawnDebris(V, b.sx * (0.35 + r2() * .15), b.sy * (0.32 + r2() * .15), b.sz * (0.35 + r2() * .15), rv, rw, c, false, 10 + r2() * 6);
    }
    chips(p0, imp || UP, 5, cmin * 0.16, 3 * pw, b.col);
    for (let j = 0; j < 5; j++) dust(V.copy(p0).add(tB.set((r2() - .5) * b.sx, (r2() - .5) * b.sy, (r2() - .5) * b.sz)), cmin * (1 + r2() * .6), 2.2, 0.8);
    const far = Math.hypot(p0.x - focusX, p0.z - focusZ);
    api.shake = Math.min(1, api.shake + 0.12 / (1 + far / 12));
    checkStructure(b);
    if (b.left <= 0) { b.gone = true; releaseBlock(b); }
  }
  // splash > 0: blocks within that many metres of the hit also take damage
  function hurt(b, ci, amt, imp, splash, power, ax, sg) {
    if (b.gone || (!b.alive && !splitBuilding(b))) return false;
    b.dmg += amt; api.stats.hits++;
    let broke = hurtCell(b, ci, amt, imp, ax * 2 + (sg > 0 ? 1 : 0) + 1, power);
    if (splash > 0) {
      const c0 = cellCenterLocal(b, ci, new THREE.Vector3());
      for (let cj = 0; cj < b.n; cj++) {
        if (cj === ci || !b.alive || !b.alive[cj]) continue;
        const dd = cellCenterLocal(b, cj, V2).distanceTo(c0); if (dd >= splash) continue;
        hurtCell(b, cj, amt * (1 - dd / splash), imp, 0, power);
      }
    }
    return broke;
  }
  function hurtCell(b, ci, amt, imp, insetCode, power) {
    if (!b.alive || !b.alive[ci]) return false;
    b.hp[ci] -= amt;
    if (b.hp[ci] <= 0) { breakCell(b, ci, imp, power); return true; }
    if (insetCode && !b.inset[ci] && b.hp[ci] < b.hpMax * 0.5) { b.inset[ci] = insetCode; writeCell(b, ci); }
    colorCell(b, ci);
    return false;
  }

  // Blocks that lose their support fall. Support comes from the ground floor up through touching blocks;
  // a floor with under 35 % of its blocks left gives way, and everything above it falls.
  const pivot = new THREE.Vector3(), om = new THREE.Vector3(), lean = new THREE.Vector3();
  function checkStructure(b) {
    const { nx, ny, nz } = b, per = nx * nz;
    let fail = ny;
    for (let j = 0; j < ny - 1; j++) {
      let cnt = 0, above = 0;
      for (let q = 0; q < per; q++) cnt += b.alive[j * per + q];
      for (let q = (j + 1) * per; q < (j + 2) * per; q++) above += b.alive[q];
      if (above && cnt / per < 0.35) { fail = j; break; }
    }
    const ok = new Uint8Array(b.n), st = [];
    if (fail > 0) for (let q = 0; q < per; q++) if (b.alive[q]) { ok[q] = 1; st.push(q); }
    while (st.length) {
      const ci = st.pop(); const [i, j, k] = cellIJK(b, ci);
      const nb = [[i - 1, j, k], [i + 1, j, k], [i, j - 1, k], [i, j + 1, k], [i, j, k - 1], [i, j, k + 1]];
      for (const [a, c, e] of nb) {
        if (a < 0 || a >= nx || c < 0 || c >= ny || e < 0 || e >= nz || c >= fail) continue;
        const cj = cellIdx(b, a, c, e); if (b.alive[cj] && !ok[cj]) { ok[cj] = 1; st.push(cj); }
      }
    }
    const fall = []; for (let ci = 0; ci < b.n; ci++) if (b.alive[ci] && !ok[ci]) fall.push(ci);
    if (!fall.length) return;
    api.stats.collapses++;
    // which way does it lean? toward the side where blocks are missing in the floor that gave way
    const jf = fail < ny ? fail : 0; let mx = 0, mz = 0, nm = 0;
    for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) if (!b.alive[cellIdx(b, i, jf, k)]) { mx += -b.hw + (i + .5) * b.sx; mz += -b.hd + (k + .5) * b.sz; nm++; }
    if (nm && Math.hypot(mx, mz) > 0.01) dirToWorld(b, mx, 0, mz, lean).normalize(); else lean.set(r2() - .5, 0, r2() - .5).normalize();
    pivot.set(b.cx, jf * b.sy, b.cz).addScaledVector(lean, b.rad * 0.6);
    om.crossVectors(UP, lean).multiplyScalar(fail < ny ? 0.35 + r2() * 0.3 : 0.15 + r2() * 0.2);
    const tall = fall.length > 60;
    for (const ci of fall) {
      b.alive[ci] = 0; b.left--; writeCell(b, ci); removeMarks(b, ci);
      cellCenterLocal(b, ci, V2); localToWorld(b, V2, V);
      rv.crossVectors(om, tB.subVectors(V, pivot)); rv.x += (r2() - .5) * .4; rv.z += (r2() - .5) * .4;
      rw.copy(om).add(tB.set(r2() - .5, r2() - .5, r2() - .5).multiplyScalar(0.3));
      const f = 1 - clamp(b.hp[ci] / b.hpMax, 0, 1); rc.copy(b.col).lerp(DARK, f * 0.6);
      const d = spawnDebris(V, b.sx * 0.98, b.sy * 0.98, b.sz * 0.98, rv, rw, rc, true, 14);
      if (d) { d.q.copy(b.q); d.rh = Math.min(b.sx, b.sy, b.sz) * 0.5; }
      if (!tall || r2() < 0.35) dust(V, Math.min(b.sx, b.sz) * 1.2, 2.5, 0.6);
    }
    if (b.left <= 0 && !b.gone) { b.gone = true; releaseBlock(b); }
  }

  // ------------------------------------------------------------------ attacks
  const dirN = new THREE.Vector3();
  // A bullet hit h (from rayCast). Returns true if it broke a block (a piercing bullet may carry on).
  function bulletHit(h, vel, W) {
    const b = h.b, ci = h.ci;
    dirN.copy(vel).normalize();
    addMark(scars, h, 0.42 + r2() * 0.3, 0.42 + r2() * 0.3, null);
    const sp = api.fx.sparks; if (sp) { sp.spawn(h.p, 7, 0xffc070, 5, .3); sp.spawn(h.p, 3, 0xd8dde6, 3, .4, 12); }
    chips(h.p, h.n, 1 + (r2() < 0.5 ? 1 : 0), 0.11, 2.5, b.col);
    dust(h.p, 0.9, 1.0, 0.4);
    return hurt(b, ci, W.dmg, dirN, W.splash || 0, 1, h.ax, h.sg);
  }
  // Sword: call every frame of the hitting part of a swing. id changes with each new swing.
  const sw = { id: -1, hits: new Set(), count: 0, tip: new THREE.Vector3(), has: false };
  const sp0 = new THREE.Vector3(), sd = new THREE.Vector3(), tipMove = new THREE.Vector3();
  function slash(base, tip, chest, id, W, power) {
    if (id !== sw.id) { sw.id = id; sw.hits.clear(); sw.count = 0; sw.has = false; }
    if (sw.has) tipMove.subVectors(tip, sw.tip); else tipMove.set(0, 0, 0);
    sw.tip.copy(tip); sw.has = true;
    if (sw.count >= W.cells) return 0;
    let n = 0;
    for (const s of [0.4, 0.7, 1.0]) {
      sp0.copy(base).lerp(tip, s); sd.subVectors(sp0, chest);
      const L = sd.length(); if (L < 1e-3) continue; sd.divideScalar(L);
      const h = rayCast(chest, sd, L + 0.25, false); if (!h) continue;
      const key = h.b.id * 4096 + h.ci; if (sw.hits.has(key)) continue;
      sw.hits.add(key); sw.count++; n++;
      const along = tipMove.lengthSq() > 1e-6 ? tipMove.clone().normalize() : tB.crossVectors(h.n, UP).normalize();
      addMark(gashes, h, 0.34 + r2() * 0.12, 1.5 + r2() * 0.8, along);
      const spk = api.fx.sparks; if (spk) { spk.spawn(h.p, 14, 0x9ff3ff, 7, .35); spk.spawn(h.p, 6, 0xffffff, 4, .25); }
      const hb = h.b, hci = h.ci, hax = h.ax, hsg = h.sg, hp = h.p.clone(), hn = h.n.clone();
      chips(hp, hn, 3, 0.16, 3.5 * (power || 1), hb.col);
      dust(hp, 1.3, 1.4, 0.5);
      hurt(hb, hci, W.dmg, sd.clone(), W.splash || 0, power || 1, hax, hsg);
      if (sw.count >= W.cells) break;
    }
    return n;
  }

  // ------------------------------------------------------------------ per frame
  const eu = new THREE.Quaternion(), wn = new THREE.Vector3();
  function update(dt, camera, renderer) {
    clock += dt;
    if (camera && renderer) dmatP.uniforms.uScale.value = renderer.domElement.height / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
    api.shake = Math.max(0, api.shake - dt * 1.6);
    // debris
    if (active > 0) {
      for (let i = 0; i < DEBRIS; i++) {
        const d = D[i]; if (!d.on) continue;
        d.age += dt;
        let fade = 1;
        if (d.age > d.life) { fade = 1 - (d.age - d.life) / 0.9; if (fade <= 0) { killDebris(i); continue; } }
        if (!d.rest) {
          d.v.y -= 20 * dt; d.p.addScaledVector(d.v, dt);
          const wl = d.w.length(); if (wl > 1e-4) { eu.setFromAxisAngle(wn.copy(d.w).divideScalar(wl), wl * dt); d.q.premultiply(eu); }
        }
        let fy = 0, on = null;
        const bot = d.p.y - d.rh, top = solidAt(d.p.x, bot, d.p.z);
        if (top !== null && top - bot < 0.9 + Math.abs(d.v.y) * dt * 2) { fy = top; on = { b: T.b, ci: T.ci }; }
        if (d.rest && bot > fy + 0.04) d.rest = false;   // what it lay on is gone
        if (d.p.y - d.rh < fy) {
          d.p.y = fy + d.rh;
          const imp = -d.v.y;
          if (d.big && imp > 5) { shatter(i, on); continue; }
          if (imp > 1.6) { d.v.y = imp * 0.28; d.v.x *= 0.7; d.v.z *= 0.7; d.w.multiplyScalar(0.6); }
          else {
            d.v.y = 0; const k = Math.max(0, 1 - 9 * dt); d.v.x *= k; d.v.z *= k; d.w.multiplyScalar(Math.max(0, 1 - 7 * dt));
            if (d.v.x * d.v.x + d.v.z * d.v.z < 0.01 && d.w.lengthSq() < 0.05) { d.rest = true; d.v.set(0, 0, 0); d.w.set(0, 0, 0); }
          }
        }
        if (d.big && d.age > d.life - 0.2 && !d.rest) d.life += 1;   // a falling block breaks up rather than vanishing in the air
        deb.setMatrixAt(i, M.compose(d.p, d.q, Sc.copy(d.s).multiplyScalar(fade)));
      }
      deb.instanceMatrix.needsUpdate = true;
    }
    // dust
    if (dustOn > 0) {
      let any = false;
      for (let i = 0; i < DUST; i++) {
        const q = DP[i];
        if (q.life <= 0) { if (dsize[i] !== 0) { dsize[i] = 0; dalpha[i] = 0; } continue; }
        any = true; q.life -= dt; const t = 1 - q.life / q.max;
        q.v.multiplyScalar(1 - 1.5 * dt);
        dpos[i * 3] += q.v.x * dt; dpos[i * 3 + 1] += q.v.y * dt; dpos[i * 3 + 2] += q.v.z * dt;
        dsize[i] = q.s0 + (q.s1 - q.s0) * Math.sqrt(t);
        dalpha[i] = q.a * Math.min(1, t * 6) * (1 - t) * (1 - t);
      }
      dgeo.attributes.position.needsUpdate = dgeo.attributes.aSize.needsUpdate = dgeo.attributes.aAlpha.needsUpdate = true;
      if (!any) dustOn--;
    }
    // uploads
    if (dirtyHi >= 0) { const a = cells.instanceMatrix; a.clearUpdateRanges(); a.addUpdateRange(dirtyLo * 16, (dirtyHi - dirtyLo + 1) * 16); a.needsUpdate = true; dirtyLo = 1e9; dirtyHi = -1; }
    if (cdHi >= 0) { const a = cells.instanceColor; a.clearUpdateRanges(); a.addUpdateRange(cdLo * 3, (cdHi - cdLo + 1) * 3); a.needsUpdate = true; cdLo = 1e9; cdHi = -1; }
    for (const P of [scars, gashes]) if (P.dirty) { P.m.instanceMatrix.needsUpdate = true; P.dirty = false; }
  }
  function setFocus(p) { focusX = p.x; focusZ = p.z; }

  return Object.assign(api, { buildings: BLD, rayCast, collideActor, support, heightBelow, bulletHit, slash, update, setFocus });
}
