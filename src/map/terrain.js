import { HEIGHTMAP } from '../data/campusHeightmap.js';
import { PLAZA, STAIRS } from '../data/campusFeatures.js';

/**
 * Real Kwangwoon University terrain (광운대 실제 지형).
 * 1) Natural ground: smoothed SRTM elevation grid (40m spacing), Catmull-Rom bicubic.
 * 2) Built landscape on top: the raised round plaza with its sunken ring steps, and real
 *    staircases. Everything that walks, lands or rolls uses getTerrainHeight, so stairs are walkable.
 * Heights are meters relative to the central plaza area.
 */
const { step, half, n, data } = HEIGHTMAP;

function cell(r, c) {
  r = r < 0 ? 0 : r > n - 1 ? n - 1 : r;
  c = c < 0 ? 0 : c > n - 1 ? n - 1 : c;
  return data[r * n + c];
}

function catmull(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}

export function getNaturalHeight(x, z) {
  const fx = Math.min(n - 1, Math.max(0, (x + half) / step));
  const fz = Math.min(n - 1, Math.max(0, (z + half) / step));
  const c = Math.min(n - 2, Math.floor(fx));
  const r = Math.min(n - 2, Math.floor(fz));
  const tx = fx - c;
  const tz = fz - r;
  const rows = [];
  for (let k = -1; k <= 2; k++) {
    rows.push(catmull(cell(r + k, c - 1), cell(r + k, c), cell(r + k, c + 1), cell(r + k, c + 2), tx));
  }
  // Pure 1:1 real elevation (meters) from 10m-grid Zoom-15 Terrarium DEM (zero artificial distortion)
  return catmull(rows[0], rows[1], rows[2], rows[3], tz);
}

/* ---------------------------- built landscape ---------------------------- */

export const PLAZA_LEVEL = getNaturalHeight(PLAZA.x, PLAZA.z) + PLAZA.lift;

function smooth01(t) {
  t = Math.max(0, Math.min(1, t));
  return t * t * (3 - 2 * t);
}

function plazaHeight(x, z, natural) {
  const d = Math.hypot(x - PLAZA.x, z - PLAZA.z);
  // Flat upper campus terrace between 복지관 inner edge (-45, 35) and 광운스퀘어 (-5, 22) ("그 위에는 그냥 평지야")
  if (x >= -46 && x <= -18 && z >= 14 && z <= 46) {
    const tBlend = Math.min(1, Math.max(0, (x + 46) / 4));
    if (d > PLAZA.radius) return natural + (PLAZA_LEVEL - natural) * tBlend;
  }
  if (d > PLAZA.radius + PLAZA.blend) return null;
  let h = PLAZA_LEVEL;
  // sunken centre: ring steps going down toward the middle
  const rings = PLAZA.rings;
  for (let i = rings.length - 1; i >= 0; i--) {
    if (d < rings[i]) h = PLAZA_LEVEL - (rings.length - i) * PLAZA.ringStep;
  }
  if (d <= PLAZA.radius) return h;
  // outer band: blend to natural ground, but if the ground falls away a lot keep a hard retaining edge
  const t = smooth01((d - PLAZA.radius) / PLAZA.blend);
  if (PLAZA_LEVEL - natural > 1.2) return t < 0.15 ? PLAZA_LEVEL : natural;
  return PLAZA_LEVEL + (natural - PLAZA_LEVEL) * t;
}

// Pre-compute stair geometry (bottom/top heights refreshed after building pads are registered)
export const STAIR_FLIGHTS = STAIRS.map((s) => {
  const [ax, az] = s.a;
  const [bx, bz] = s.b;
  const len = Math.hypot(bx - ax, bz - az);
  const ux = (bx - ax) / len;
  const uz = (bz - az) / len;
  const hA = s.fromPlaza ? PLAZA_LEVEL : getNaturalHeight(ax, az);
  const hB = s.toPlaza ? PLAZA_LEVEL : getNaturalHeight(bx, bz);
  const rise = Math.abs(hB - hA);
  const steps = Math.max(4, Math.min(32, Math.round(Math.max(rise / 0.17, len / 0.72))));
  return { ...s, ax, az, bx, bz, len, ux, uz, hA, hB, steps };
});

function refreshStairFlights() {
  for (const f of STAIR_FLIGHTS) {
    const natA = getNaturalHeight(f.ax, f.az);
    f.hA = f.fromPlaza ? PLAZA_LEVEL : buildingPadHeight(f.ax, f.az, natA);
    const natB = getNaturalHeight(f.bx, f.bz);
    f.hB = f.toPlaza ? PLAZA_LEVEL : buildingPadHeight(f.bx, f.bz, natB);
    const rise = Math.abs(f.hB - f.hA);
    // Architectural step count: ~17cm riser, capped so treads are crisp (~0.45-0.75m)
    f.steps = Math.max(4, Math.min(32, Math.round(Math.max(rise / 0.17, f.len / 0.72))));
  }
}

function stairHeight(x, z, forMesh = false) {
  for (const f of STAIR_FLIGHTS) {
    const rx = x - f.ax;
    const rz = z - f.az;
    const along = rx * f.ux + rz * f.uz;
    const across = -rx * f.uz + rz * f.ux;
    if (along < -0.3 || along > f.len + 0.3 || Math.abs(across) > f.width / 2 + (forMesh ? 0.6 : 0)) continue;
    const t = Math.max(0, Math.min(1, along / f.len));
    const rampY = f.hA + (f.hB - f.hA) * t;
    // Depress raw terrain mesh vertices slightly under built 3D stairs so snow triangles NEVER poke through treads
    return forMesh ? rampY - 0.28 : rampY;
  }
  return null;
}

/* ---------------------------- building pad grading ---------------------------- */
const PAD_APRON = 4.2;
const PAD_BLEND = 6.8;
const PAD_MARGIN = PAD_APRON + PAD_BLEND;
const PAD_GRID_CELL = 24;
let padGrid = new Map();

function pointInPoly2D(x, z, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], zi = poly[i][1];
    const xj = poly[j][0], zj = poly[j][1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-9) + xi) inside = !inside;
  }
  return inside;
}

function distToPolyEdges(x, z, poly) {
  let minD = Infinity;
  const len = poly.length;
  for (let i = 0; i < len; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % len];
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const l2 = dx * dx + dz * dz;
    let t = l2 > 1e-9 ? ((x - a[0]) * dx + (z - a[1]) * dz) / l2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const d = Math.hypot(x - (a[0] + dx * t), z - (a[1] + dz * t));
    if (d < minD) minD = d;
  }
  return minD;
}

/**
 * Registers leveled building pads (대지 평탄화) into the terrain heightfield so no building is
 * sliced diagonally or buried by raw SRTM slopes. Must be called before building the terrain mesh.
 */
export function registerBuildingPads(buildings) {
  padGrid = new Map();
  for (const b of buildings || []) {
    const poly = b.polygon;
    if (!poly || poly.length < 3) continue;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    let minH = Infinity, maxH = -Infinity, sumH = 0, sumX = 0, sumZ = 0;
    for (const [x, z] of poly) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
      const h = getNaturalHeight(x, z);
      if (h < minH) minH = h;
      if (h > maxH) maxH = h;
      sumH += h;
      sumX += x;
      sumZ += z;
    }
    const cx = sumX / poly.length;
    const cz = sumZ / poly.length;
    const ch = getNaturalHeight(cx, cz);
    if (ch < minH) minH = ch;
    if (ch > maxH) maxH = ch;

    // Level pad computed purely from real DEM elevation under the building footprint (zero fake elevation boosts)
    const diff = maxH - minH;
    const padY = diff < 0.8 ? (sumH + ch) / (poly.length + 1) : minH + diff * 0.65;

    b.padY = padY;
    b.minNaturalY = minH;
    b.maxNaturalY = maxH;

    const pad = {
      poly,
      padY,
      minX: minX - PAD_MARGIN,
      maxX: maxX + PAD_MARGIN,
      minZ: minZ - PAD_MARGIN,
      maxZ: maxZ + PAD_MARGIN,
    };

    const gx0 = Math.floor(pad.minX / PAD_GRID_CELL);
    const gx1 = Math.floor(pad.maxX / PAD_GRID_CELL);
    const gz0 = Math.floor(pad.minZ / PAD_GRID_CELL);
    const gz1 = Math.floor(pad.maxZ / PAD_GRID_CELL);
    for (let gx = gx0; gx <= gx1; gx++) {
      for (let gz = gz0; gz <= gz1; gz++) {
        const key = `${gx},${gz}`;
        let list = padGrid.get(key);
        if (!list) {
          list = [];
          padGrid.set(key, list);
        }
        list.push(pad);
      }
    }
  }
  refreshStairFlights();
}

function buildingPadHeight(x, z, natural) {
  if (padGrid.size === 0) return natural;
  const key = `${Math.floor(x / PAD_GRID_CELL)},${Math.floor(z / PAD_GRID_CELL)}`;
  const list = padGrid.get(key);
  if (!list) return natural;

  let weightSum = 0;
  let heightSum = 0;
  let maxWeight = 0;
  let exactPadY = null;

  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    if (x < p.minX || x > p.maxX || z < p.minZ || z > p.maxZ) continue;
    let w = 0;
    if (pointInPoly2D(x, z, p.poly)) {
      // Strictly own pad inside footprint (if overlapping pads exist, prefer lowest to avoid burying neighbors)
      exactPadY = exactPadY === null ? p.padY : Math.min(exactPadY, p.padY);
      continue;
    } else {
      const d = distToPolyEdges(x, z, p.poly);
      if (d <= 0.35) {
        exactPadY = exactPadY === null ? p.padY : Math.min(exactPadY, p.padY);
        continue;
      }
      if (d <= PAD_APRON) w = 1;
      else if (d < PAD_MARGIN) w = 1 - smooth01((d - PAD_APRON) / PAD_BLEND);
    }
    if (w > 0) {
      weightSum += w;
      heightSum += w * p.padY;
      if (w > maxWeight) maxWeight = w;
    }
  }

  if (exactPadY !== null) return exactPadY;
  if (weightSum === 0) return natural;
  const target = heightSum / weightSum;
  return natural + (target - natural) * maxWeight;
}

/* ---------------------------- flat roadbed grading ---------------------------- */
const ROAD_GRID_CELL = 24;
const ROAD_BLEND = 4.5;
let roadGrid = new Map();

/**
 * Registers smoothly graded, laterally flat roadbeds into the terrain heightfield so roads
 * NEVER tilt sideways or have bumpy DEM ripples across their width.
 */
export function registerRoadBeds(roads) {
  roadGrid = new Map();
  for (const r of roads || []) {
    const pts = r.points;
    if (!pts || pts.length < 2) continue;
    const width = r.width || 6.5;
    if (width < 5.5) continue; // footpaths follow natural slope
    const halfW = width * 0.5 + 1.0;

    // Sample natural elevation along polyline vertices and smooth out bumps (4-pass Laplacian smoothing)
    let ys = pts.map(([x, z]) => getNaturalHeight(x, z));
    for (let pass = 0; pass < 4; pass++) {
      const next = [...ys];
      for (let i = 1; i < ys.length - 1; i++) {
        next[i] = ys[i - 1] * 0.25 + ys[i] * 0.5 + ys[i + 1] * 0.25;
      }
      ys = next;
    }
    // Keep wide avenues (광운로 등) extra level by pulling gently toward their local segment median
    if (width >= 11 && ys.length >= 3) {
      const avg = ys.reduce((a, b) => a + b, 0) / ys.length;
      ys = ys.map((y) => y * 0.45 + avg * 0.55);
    }

    for (let i = 0; i < pts.length - 1; i++) {
      const [x1, z1] = pts[i];
      const [x2, z2] = pts[i + 1];
      const dx = x2 - x1;
      const dz = z2 - z1;
      const l2 = dx * dx + dz * dz;
      if (l2 < 0.25) continue;
      const margin = halfW + ROAD_BLEND;
      const seg = {
        x1, z1, x2, z2, dx, dz, l2,
        y1: ys[i], y2: ys[i + 1],
        halfW,
        margin,
        minX: Math.min(x1, x2) - margin,
        maxX: Math.max(x1, x2) + margin,
        minZ: Math.min(z1, z2) - margin,
        maxZ: Math.max(z1, z2) + margin,
      };
      const gx0 = Math.floor(seg.minX / ROAD_GRID_CELL);
      const gx1 = Math.floor(seg.maxX / ROAD_GRID_CELL);
      const gz0 = Math.floor(seg.minZ / ROAD_GRID_CELL);
      const gz1 = Math.floor(seg.maxZ / ROAD_GRID_CELL);
      for (let gx = gx0; gx <= gx1; gx++) {
        for (let gz = gz0; gz <= gz1; gz++) {
          const key = `${gx},${gz}`;
          let list = roadGrid.get(key);
          if (!list) {
            list = [];
            roadGrid.set(key, list);
          }
          list.push(seg);
        }
      }
    }
  }
}

function roadBedHeight(x, z, baseH) {
  if (roadGrid.size === 0) return baseH;
  const key = `${Math.floor(x / ROAD_GRID_CELL)},${Math.floor(z / ROAD_GRID_CELL)}`;
  const list = roadGrid.get(key);
  if (!list) return baseH;

  let wSum = 0;
  let hSum = 0;
  let maxW = 0;
  for (let i = 0; i < list.length; i++) {
    const s = list[i];
    if (x < s.minX || x > s.maxX || z < s.minZ || z > s.maxZ) continue;
    let t = ((x - s.x1) * s.dx + (z - s.z1) * s.dz) / s.l2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const px = s.x1 + s.dx * t;
    const pz = s.z1 + s.dz * t;
    const d = Math.hypot(x - px, z - pz);
    if (d >= s.margin) continue;
    const w = d <= s.halfW ? 1 : 1 - smooth01((d - s.halfW) / ROAD_BLEND);
    const ry = s.y1 + (s.y2 - s.y1) * t;
    wSum += w;
    hSum += w * ry;
    if (w > maxW) maxW = w;
  }
  if (wSum === 0) return baseH;
  const target = hSum / wSum;
  return baseH + (target - baseH) * maxW;
}

export function getTerrainHeight(x, z) {
  const natural = getNaturalHeight(x, z);
  const s = stairHeight(x, z, false);
  if (s !== null) return s;
  const p = plazaHeight(x, z, natural);
  if (p !== null) return p;
  const withPad = buildingPadHeight(x, z, natural);
  return roadBedHeight(x, z, withPad);
}

/** Height used for rendering the snowy ground mesh (depresses slightly under built 3D stairs/plaza to eliminate z-fighting spikes). */
export function getTerrainMeshHeight(x, z) {
  const natural = getNaturalHeight(x, z);
  const s = stairHeight(x, z, true);
  if (s !== null) return s;
  const p = plazaHeight(x, z, natural);
  if (p !== null) return p - 0.06;
  const withPad = buildingPadHeight(x, z, natural);
  return roadBedHeight(x, z, withPad);
}

/* Snow ground mesh layout (PlaneGeometry(SIZE, SIZE, SEGMENTS, SEGMENTS) rotated flat) */
export const TERRAIN_MESH_SIZE = 1200;
export const TERRAIN_MESH_SEGMENTS = 400;
const LATTICE = TERRAIN_MESH_SIZE / TERRAIN_MESH_SEGMENTS;
const LATTICE_ORIGIN = -TERRAIN_MESH_SIZE / 2;

/**
 * Triangle positions for a ground overlay (grass, lawn) that lies exactly parallel to the snow mesh:
 * same lattice, same diagonal, same heights, lifted by `offset`. A patch sampled on any other grid
 * cuts through the snow wherever the real DEM curves.
 */
export function terrainPatchPositions(polygon, offset) {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const [x, z] of polygon) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  const i0 = Math.floor((minX - LATTICE_ORIGIN) / LATTICE);
  const i1 = Math.ceil((maxX - LATTICE_ORIGIN) / LATTICE);
  const j0 = Math.floor((minZ - LATTICE_ORIGIN) / LATTICE);
  const j1 = Math.ceil((maxZ - LATTICE_ORIGIN) / LATTICE);
  const pos = [];
  const h = (x, z) => getTerrainMeshHeight(x, z) + offset;
  for (let i = i0; i < i1; i++) {
    const x0 = LATTICE_ORIGIN + i * LATTICE;
    const x1 = x0 + LATTICE;
    for (let j = j0; j < j1; j++) {
      const z0 = LATTICE_ORIGIN + j * LATTICE;
      const z1 = z0 + LATTICE;
      if (!pointInPoly2D(x0 + LATTICE / 2, z0 + LATTICE / 2, polygon)) continue;
      // Matches PlaneGeometry's split: (a, b, d) + (b, c, d) with a=(x0,z0) b=(x0,z1) c=(x1,z1) d=(x1,z0)
      const a = [x0, h(x0, z0), z0];
      const b = [x0, h(x0, z1), z1];
      const c = [x1, h(x1, z1), z1];
      const d = [x1, h(x1, z0), z0];
      pos.push(...a, ...b, ...d, ...b, ...c, ...d);
    }
  }
  return pos;
}

/** Lowest terrain height under a polygon footprint (used to sink building foundations). */
export function getFootprintMinHeight(polygon) {
  let min = Infinity;
  const len = polygon.length;
  for (let i = 0; i < len; i++) {
    const [x1, z1] = polygon[i];
    const [x2, z2] = polygon[(i + 1) % len];
    min = Math.min(min, getNaturalHeight(x1, z1), getTerrainHeight(x1, z1));
    // Also check edge midpoint for long walls over curved terrain
    const mx = (x1 + x2) * 0.5;
    const mz = (z1 + z2) * 0.5;
    min = Math.min(min, getNaturalHeight(mx, mz), getTerrainHeight(mx, mz));
  }
  return min;
}

/** Max step a walker can climb without jumping (curbs & stairs yes, retaining walls no). */
export const MAX_STEP_UP = 0.6;
