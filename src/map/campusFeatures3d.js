import * as THREE from 'three';
import { getTerrainHeight, getNaturalHeight, PLAZA_LEVEL, STAIR_FLIGHTS, terrainPatchPositions } from './terrain.js';
import { placeGates } from './gates.js';
import { PLAZA, AMPHITHEATER, TERRACES, LIBRARY_LAWN, LIBRARY, ENTRANCES } from '../data/campusFeatures.js';

/**
 * Builds the hand-traced campus landscape: round stepped plaza, staircases, terraced planters,
 * the 80주년기념관(중앙도서관) details, real gates and building entrances.
 * Static meshes go through the shared batcher; returns extra collision (walls + cover).
 */

const M = {
  granite: new THREE.MeshLambertMaterial({ color: '#b9b7b2' }),
  graniteDark: new THREE.MeshLambertMaterial({ color: '#8f8c86' }),
  paving: new THREE.MeshLambertMaterial({ color: '#cfd2d6', polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
  pavingWarm: new THREE.MeshLambertMaterial({ color: '#c7b8a6', polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
  snow: new THREE.MeshLambertMaterial({ color: '#eef3f8' }),
  rail: new THREE.MeshLambertMaterial({ color: '#2a3138' }),
  soil: new THREE.MeshLambertMaterial({ color: '#e4ebf1' }),
  shrub: new THREE.MeshLambertMaterial({ color: '#3f6b4c' }),
  glass: new THREE.MeshLambertMaterial({ color: '#5f96b8', transparent: true, opacity: 0.78 }),
  atriumBack: new THREE.MeshLambertMaterial({ color: '#1b2836' }),
  frame: new THREE.MeshLambertMaterial({ color: '#3b434c' }),
  solar: new THREE.MeshLambertMaterial({ color: '#1e3a5f' }),
  solarFrame: new THREE.MeshLambertMaterial({ color: '#9aa3ad' }),
  lawn: new THREE.MeshLambertMaterial({ color: '#9fc0ab', side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }),
  path: new THREE.MeshLambertMaterial({ color: '#d9d4cb', polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }),
  gateStone: new THREE.MeshLambertMaterial({ color: '#9c968d' }),
  booth: new THREE.MeshLambertMaterial({ color: '#e5e1da' }),
};

/* Hand-placed retaining walls are only built where the real DEM supports them. */
const MIN_RETAINING_DROP = 1.0; // the low side must sit at least this far below the wall top (m)
const MAX_RETAINED_GAP = 1.2; // the retained (high) side must be within this of the wall top (m)

/** Mean of (topY - ground) over 9 samples along a line; `at(t)` maps t in [0,1] to [x, z]. */
function meanDrop(topY, at) {
  let sum = 0;
  for (let i = 0; i <= 8; i++) {
    const [x, z] = at(i / 8);
    sum += topY - getTerrainHeight(x, z);
  }
  return sum / 9;
}

/** Clean flat-faced extruded triangular pediment (no pinched cone creases). */
function createPedimentGeometry(width, height, depth) {
  const s = new THREE.Shape();
  s.moveTo(-width / 2, 0);
  s.lineTo(width / 2, 0);
  s.lineTo(0, height);
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false });
  geo.translate(0, 0, -depth / 2);
  return geo;
}

function signTexture(title, sub, { bg = '#14213d', fg = '#ffffff', subFg = null, accent = '#fbbf24', w = 1024, h = 256 } = {}) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = accent;
  ctx.fillRect(0, h - 14, w, 14);
  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  // Auto-scale title font so long English/Korean titles NEVER clip at the edges
  let titleSize = Math.round(h * 0.40);
  ctx.font = `900 ${titleSize}px "Noto Sans KR", sans-serif`;
  while (titleSize > 28 && ctx.measureText(title).width > w * 0.88) {
    titleSize -= 4;
    ctx.font = `900 ${titleSize}px "Noto Sans KR", sans-serif`;
  }
  ctx.fillText(title, w / 2, h * 0.50);
  if (sub) {
    let subSize = Math.round(h * 0.16);
    ctx.font = `700 ${subSize}px "Noto Sans KR", sans-serif`;
    while (subSize > 16 && ctx.measureText(sub).width > w * 0.88) {
      subSize -= 2;
      ctx.font = `700 ${subSize}px "Noto Sans KR", sans-serif`;
    }
    ctx.fillStyle = subFg || (fg === '#ffffff' ? '#cbd5e1' : '#334155');
    ctx.fillText(sub, w / 2, h * 0.78);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function signMesh(width, height, tex) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(width, height), new THREE.MeshBasicMaterial({ map: tex }));
  return m;
}

const V = (x, y, z) => new THREE.Vector3(x, y, z);

export function buildCampusFeatures(worldGroup, batch, buildings, outlines) {
  const extraWalls = []; // collision segments {a,b,type,minY,maxY}
  const extraCovers = []; // AABB covers
  const extraSurfaces = []; // walkable 3D stair/ramp surfaces

  function buildSlopedCheekGeo(x0, z0, y0Bot, y0Top, x1, z1, y1Bot, y1Top, thickness) {
    const dx = x1 - x0;
    const dz = z1 - z0;
    const len = Math.hypot(dx, dz);
    if (len < 1e-4) return null;
    const nx = (-dz / len) * (thickness * 0.5);
    const nz = (dx / len) * (thickness * 0.5);
    const v = [
      [x0 + nx, y0Bot, z0 + nz],
      [x0 + nx, y0Top, z0 + nz],
      [x1 + nx, y1Top, z1 + nz],
      [x1 + nx, y1Bot, z1 + nz],
      [x0 - nx, y0Bot, z0 - nz],
      [x0 - nx, y0Top, z0 - nz],
      [x1 - nx, y1Top, z1 - nz],
      [x1 - nx, y1Bot, z1 - nz],
    ];
    const quads = [
      [0, 3, 2, 1],
      [7, 4, 5, 6],
      [1, 2, 6, 5],
      [4, 7, 3, 0],
      [4, 0, 1, 5],
      [3, 7, 6, 2],
    ];
    const pos = [];
    for (const [a, b, c, d] of quads) pos.push(...v[a], ...v[b], ...v[c], ...v[a], ...v[c], ...v[d]);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.computeVertexNormals();
    return geo;
  }

  /* ------------------------------ 광운스퀘어 · 프리즘 파크 (Prism Park Central Sunken Plaza) ------------------------------ */
  {
    const { x, z, radius, rings, ringStep } = PLAZA;
    const top = PLAZA_LEVEL;
    const benchWoodMat = new THREE.MeshLambertMaterial({ color: '#9c6b3f' });
    const prismLineMat = new THREE.MeshLambertMaterial({ color: '#64748b', polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
    const bollardGlowMat = new THREE.MeshBasicMaterial({ color: '#fef08a' });

    // Outer paved granite promenade annulus around 광운스퀘어
    const outer = new THREE.RingGeometry(rings[rings.length - 1], radius + 0.2, 64, 1);
    outer.rotateX(-Math.PI / 2);
    batch.add(outer, M.paving, V(x, top + 0.08, z));
    for (const r of [18.8, radius - 0.35]) {
      const band = new THREE.RingGeometry(r - 0.35, r, 64, 1);
      band.rotateX(-Math.PI / 2);
      batch.add(band, M.graniteDark, V(x, top + 0.09, z));
    }

    // 4 sleek concentric sunken granite steps with warm timber seating benches (Prism Park style)
    const centerFloorY = top - rings.length * ringStep;
    for (let i = rings.length - 1; i >= 0; i--) {
      const level = top - (rings.length - i) * ringStep;
      const inner = i > 0 ? rings[i - 1] : 0;
      const tread = inner > 0 ? new THREE.RingGeometry(inner, rings[i], 64, 1) : new THREE.CircleGeometry(rings[i], 64);
      tread.rotateX(-Math.PI / 2);
      batch.add(tread, i === 0 ? M.pavingWarm : i % 2 === 0 ? M.paving : M.granite, V(x, level + 0.08, z));
      const riser = new THREE.CylinderGeometry(rings[i], rings[i], ringStep + 0.06, 64, 1, true);
      batch.add(riser, M.graniteDark, V(x, level + ringStep / 2 + 0.06, z));
      if (i >= 1) {
        const seatStrip = new THREE.RingGeometry(rings[i] - 0.72, rings[i] - 0.16, 64, 1);
        seatStrip.rotateX(-Math.PI / 2);
        batch.add(seatStrip, benchWoodMat, V(x, level + 0.105, z));
      }
      const nose = new THREE.RingGeometry(rings[i] - 0.12, rings[i], 64, 1);
      nose.rotateX(-Math.PI / 2);
      batch.add(nose, M.snow, V(x, level + ringStep + 0.09, z));
    }

    // Prism Park geometric radiating light-ray paving bands across the central sunken floor
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI;
      batch.add(new THREE.BoxGeometry(rings[0] * 1.92, 0.03, 0.35), prismLineMat, V(x, centerFloorY + 0.1, z), a);
    }
    // Central circular granite emblem medallion
    const med = new THREE.CircleGeometry(2.6, 32);
    med.rotateX(-Math.PI / 2);
    batch.add(med, M.graniteDark, V(x, centerFloorY + 0.11, z));
    // Illuminated modern plaza bollards ringing the sunken circle
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2 + Math.PI / 8;
      const bx = x + Math.cos(a) * (rings[rings.length - 1] + 0.9);
      const bz = z + Math.sin(a) * (rings[rings.length - 1] + 0.9);
      batch.add(new THREE.CylinderGeometry(0.14, 0.16, 0.95, 10), M.rail, V(bx, top + 0.55, bz));
      batch.add(new THREE.CylinderGeometry(0.145, 0.145, 0.12, 10), bollardGlowMat, V(bx, top + 0.92, bz));
    }

    // 4 cardinal radial stair aisles cutting cleanly through the sunken steps (walkable ramps!)
    for (const a of [0, Math.PI / 2, Math.PI, (Math.PI * 3) / 2]) {
      const ux = Math.cos(a);
      const uz = Math.sin(a);
      const rIn = rings[0];
      const rOut = rings[rings.length - 1];
      extraSurfaces.push({
        type: 'ramp',
        ax: x + ux * rIn,
        az: z + uz * rIn,
        bx: x + ux * rOut,
        bz: z + uz * rOut,
        width: 3.6,
        hA: centerFloorY + 0.08,
        hB: top + 0.08,
      });
    }

    // Continuous perimeter granite curb + retaining wall (deeply rooted) + parapet railing (open at ALL stairs!)
    const stairAngles = STAIR_FLIGHTS.filter((f) => f.toPlaza || f.fromPlaza).map((f) => {
      const px = f.toPlaza ? f.bx : f.ax;
      const pz = f.toPlaza ? f.bz : f.az;
      return {
        ang: Math.atan2(pz - z, px - x),
        half: Math.atan2(f.width / 2 + 1.0, radius),
      };
    });
    const segs = 96;
    for (let k = 0; k < segs; k++) {
      const a0 = (k / segs) * Math.PI * 2;
      const a1 = ((k + 1) / segs) * Math.PI * 2;
      const am = (a0 + a1) / 2;
      const ex = x + Math.cos(am) * (radius + 0.25);
      const ez = z + Math.sin(am) * (radius + 0.25);
      const ground = getNaturalHeight(ex, ez);
      const drop = top - ground;
      const inStair = stairAngles.some((s) => Math.abs(Math.atan2(Math.sin(am - s.ang), Math.cos(am - s.ang))) < s.half);
      const p0 = [x + Math.cos(a0) * (radius + 0.25), z + Math.sin(a0) * (radius + 0.25)];
      const p1 = [x + Math.cos(a1) * (radius + 0.25), z + Math.sin(a1) * (radius + 0.25)];
      const len = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) + 0.08;
      // Solid thick retaining skirt all around the plaza extending 4.0m underground (zero snow spikes!)
      const skirtH = Math.max(0.8, drop) + 4.0;
      batch.add(new THREE.BoxGeometry(len + 0.08, skirtH, 0.95), M.granite, V(ex, top + 0.1 - skirtH / 2, ez), -am + Math.PI / 2);
      if (!inStair) {
        // Continuous granite curb all around the plaza rim
        batch.add(new THREE.BoxGeometry(len, 0.36, 0.46), M.graniteDark, V(ex, top + 0.24, ez), -am + Math.PI / 2);
        if (drop > 0.45) {
          batch.add(new THREE.BoxGeometry(len, 0.06, 0.08), M.rail, V(ex, top + 1.05, ez), -am + Math.PI / 2);
          batch.add(new THREE.BoxGeometry(len, 0.04, 0.06), M.rail, V(ex, top + 0.72, ez), -am + Math.PI / 2);
          if (k % 2 === 0) batch.add(new THREE.BoxGeometry(0.06, 0.68, 0.06), M.rail, V(ex, top + 0.74, ez));
          extraWalls.push({ type: 'invisible', a: p0, b: p1, baseY: ground, maxY: top + 1.3 });
        }
      }
    }
  }

  /* ------------------------------ staircases ------------------------------ */
  for (const f of STAIR_FLIGHTS) {
    const ang = Math.atan2(f.uz, f.ux);
    const run = f.len / f.steps;
    const low = Math.min(f.hA, f.hB);
    const goingUp = f.hB >= f.hA;
    const slopePitch = Math.atan2(f.hB - f.hA, f.len);
    const slopeLen = Math.hypot(f.len, f.hB - f.hA);
    const railRot = new THREE.Euler(0, -ang, slopePitch, 'YXZ');

    for (let k = 0; k < f.steps; k++) {
      const tMid = (k + 0.5) / f.steps;
      const tTop = (k + 1) / f.steps;
      const h = f.hA + (f.hB - f.hA) * (goingUp ? tTop : k / f.steps) + 0.08;
      const cx = f.ax + f.ux * f.len * tMid;
      const cz = f.az + f.uz * f.len * tMid;
      // Solid monolithic riser rooted 3.5m below low end so treads NEVER float or show gaps
      const bottomY = low - 3.5;
      const height = Math.max(0.5, h - bottomY);
      const depth = run + 0.06;
      batch.add(new THREE.BoxGeometry(depth, height, f.width), M.granite, V(cx, bottomY + height / 2, cz), -ang);
      batch.add(new THREE.BoxGeometry(run * 0.92, 0.035, f.width - 0.16), M.snow, V(cx, h + 0.018, cz), -ang);
      batch.add(
        new THREE.BoxGeometry(0.08, 0.03, f.width - 0.12),
        M.graniteDark,
        V(cx + f.ux * run * 0.45 * (goingUp ? -1 : 1), h + 0.04, cz + f.uz * run * 0.45 * (goingUp ? -1 : 1)),
        -ang
      );
    }

    // Register smooth walkable ramp surface matching the exact visual step height
    extraSurfaces.push({
      type: 'ramp',
      ax: f.ax,
      az: f.az,
      bx: f.bx,
      bz: f.bz,
      width: f.width,
      hA: f.hA + 0.08,
      hB: f.hB + 0.08,
    });

    // Seamless vertical-ended sloped cheek walls + handrails on both sides
    const midX = (f.ax + f.bx) * 0.5;
    const midZ = (f.az + f.bz) * 0.5;
    const midH = (f.hA + f.hB) * 0.5 + 0.08;
    const wallLow = low - 3.5;
    for (const side of [-1, 1]) {
      const ox = -f.uz * side * (f.width / 2 + 0.24);
      const oz = f.ux * side * (f.width / 2 + 0.24);
      const cheekGeo = buildSlopedCheekGeo(
        f.ax + ox,
        f.az + oz,
        wallLow,
        f.hA + 0.56,
        f.bx + ox,
        f.bz + oz,
        wallLow,
        f.hB + 0.56,
        0.48
      );
      if (cheekGeo) batch.add(cheekGeo, M.graniteDark, V(0, 0, 0));
      // Continuous sloped handrail
      batch.add(new THREE.BoxGeometry(slopeLen + 0.2, 0.07, 0.08), M.rail, V(midX + ox, midH + 1.05, midZ + oz), 0, null, railRot);
      const postCount = Math.max(2, Math.ceil(f.len / 2.2));
      for (let k = 0; k <= postCount; k++) {
        const t = k / postCount;
        const h = f.hA + (f.hB - f.hA) * t + 0.08;
        batch.add(new THREE.BoxGeometry(0.06, 0.55, 0.06), M.rail, V(f.ax + f.ux * f.len * t + ox, h + 0.78, f.az + f.uz * f.len * t + oz));
      }
      extraWalls.push({
        type: 'invisible',
        a: [f.ax + ox, f.az + oz],
        b: [f.bx + ox, f.bz + oz],
        baseY: low,
        maxY: Math.max(f.hA, f.hB) + 1.3,
      });
    }
    // Continuous sloped middle handrail for wide flights
    if (f.width > 7.5) {
      batch.add(new THREE.BoxGeometry(slopeLen + 0.2, 0.06, 0.08), M.rail, V(midX, midH + 1.0, midZ), 0, null, railRot);
      const postCount = Math.max(2, Math.ceil(f.len / 2.5));
      for (let k = 0; k <= postCount; k++) {
        const t = k / postCount;
        const h = f.hA + (f.hB - f.hA) * t + 0.08;
        batch.add(new THREE.BoxGeometry(0.06, 1.0, 0.06), M.rail, V(f.ax + f.ux * f.len * t, h + 0.5, f.az + f.uz * f.len * t));
      }
    }
  }

  /* ------------------------------ terraced planters ------------------------------ */
  for (const t of TERRACES) {
    const cs = Math.cos(t.rot);
    const sn = Math.sin(t.rot);
    // Find lowest terrain among all 4 rotated corners so downhill corners NEVER float
    let minCornerY = getTerrainHeight(t.x, t.z);
    let maxCornerY = minCornerY;
    for (const sx of [-0.5, 0.5]) {
      for (const sz of [-0.5, 0.5]) {
        const wx = t.x + sx * t.w * cs - sz * t.d * sn;
        const wz = t.z + sx * t.w * sn + sz * t.d * cs;
        const ch = getTerrainHeight(wx, wz);
        if (ch < minCornerY) minCornerY = ch;
        if (ch > maxCornerY) maxCornerY = ch;
      }
    }
    const topY = maxCornerY + t.h;
    const baseBottom = minCornerY - 1.6;
    const fullH = topY - baseBottom;
    const grp = new THREE.Group();
    grp.position.set(t.x, baseBottom, t.z);
    grp.rotation.y = t.rot;
    grp.add(new THREE.Mesh(new THREE.BoxGeometry(t.w, fullH, t.d), M.granite).translateY(fullH / 2));
    grp.add(new THREE.Mesh(new THREE.BoxGeometry(t.w - 0.5, 0.1, t.d - 0.5), M.soil).translateY(fullH + 0.02));
    grp.add(new THREE.Mesh(new THREE.BoxGeometry(t.w + 0.12, 0.08, t.d + 0.12), M.snow).translateY(fullH - 0.03));
    for (let i = 0; i < Math.floor(t.w / 2.2); i++) {
      const shrub = new THREE.Mesh(new THREE.SphereGeometry(0.55, 8, 6), M.shrub);
      shrub.position.set(-t.w / 2 + 1.2 + i * 2.2, fullH + 0.35, (i % 2 ? 0.8 : -0.8));
      shrub.scale.y = 0.75;
      grp.add(shrub);
      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.45, 8, 6), M.snow);
      cap.position.copy(shrub.position).add(V(0, 0.28, 0));
      cap.scale.y = 0.4;
      grp.add(cap);
    }
    grp.updateMatrixWorld(true);
    grp.traverse((o) => o.isMesh && batch.addMesh(o));
    const half = Math.max(t.w, t.d) * 0.5;
    const acs = Math.abs(cs);
    const asn = Math.abs(sn);
    const hx = (t.w / 2) * acs + (t.d / 2) * asn;
    const hz = (t.w / 2) * asn + (t.d / 2) * acs;
    extraCovers.push({ x: t.x, z: t.z, topY, minX: t.x - hx, maxX: t.x + hx, minZ: t.z - hz, maxZ: t.z + hz, half });
  }

  /* ------------------------------ 80주년기념관 · 중앙도서관 ------------------------------ */
  const library = buildings.find((b) => b.name === LIBRARY.name);
  if (library) {
    const roofY = library.baseY + library.height;
    const poly = library.polygon;
    const { minX, maxX, minZ, maxZ } = library.bounds;
    const inside = (px, pz) => {
      let ins = false;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const [xi, zi] = poly[i];
        const [xj, zj] = poly[j];
        if (zi > pz !== zj > pz && px < ((xj - xi) * (pz - zi)) / (zj - zi + 1e-9) + xi) ins = !ins;
      }
      return ins;
    };
    // Solar array along the west half of the charcoal roof (matching Skyview)
    const panelGeo = new THREE.BoxGeometry(1.9, 0.08, 1.1);
    const tilt = new THREE.Euler(-0.32, 0, 0);
    const westSplit = minX + (maxX - minX) * 0.52;
    for (let px = minX + 2.5; px < westSplit; px += 2.4) {
      for (let pz = minZ + 2.5; pz < maxZ - 2.5; pz += 2.1) {
        if (!inside(px - 1.2, pz - 1) || !inside(px + 1.2, pz + 1) || !inside(px - 1.2, pz + 1) || !inside(px + 1.2, pz - 1)) continue;
        batch.add(panelGeo, M.solar, V(px, roofY + 0.55, pz), 0, null, tilt);
        batch.add(new THREE.BoxGeometry(0.08, 0.5, 0.08), M.solarFrame, V(px, roofY + 0.25, pz + 0.3));
      }
    }
    // Entrance pavilion on the facade facing 광운스퀘어 (open center doorway into enterable lobby!)
    const edge = nearestEdge(poly, PLAZA.x, PLAZA.z);
    if (edge) {
      const { mx, mz, nx, nz, ang } = edge;
      const gy = library.baseY;
      const ex = mx + nx * 2.2;
      const ez = mz + nz * 2.2;
      const tx = Math.cos(ang);
      const tz = Math.sin(ang);
      // Solid granite foundation plinth & paved forecourt apron flush with 1st-floor lobby
      batch.add(new THREE.BoxGeometry(19.0, 2.6, 8.0), M.granite, V(ex + nx * 1.0, gy - 1.25, ez + nz * 1.0), -ang);
      // Flanking glass wings leaving a wide 5m open center entrance portal
      for (const side of [-1, 1]) {
        const wx = ex + tx * side * 5.2;
        const wz = ez + tz * side * 5.2;
        batch.add(new THREE.BoxGeometry(5.6, 5.2, 4.2), M.glass, V(wx, gy + 2.6, wz), -ang);
      }
      for (const i of [-4, -3, -2, 2, 3, 4]) {
        batch.add(new THREE.BoxGeometry(0.14, 5.2, 0.14), M.frame, V(ex + tx * i * 2 + nx * 2.2, gy + 2.6, ez + tz * i * 2 + nz * 2.2));
      }
      // Signature white cylindrical support column & cantilevered fascia
      batch.add(new THREE.CylinderGeometry(0.45, 0.45, 5.4, 14), M.booth, V(ex + tx * 8.4 + nx * 2.6, gy + 2.7, ez + tz * 8.4 + nz * 2.6));
      batch.add(new THREE.BoxGeometry(18.5, 0.75, 6.6), M.granite, V(ex + nx * 1.1, gy + 5.6, ez + nz * 1.1), -ang);
      batch.add(new THREE.BoxGeometry(18.5, 0.08, 6.6), M.snow, V(ex + nx * 1.1, gy + 6.02, ez + nz * 1.1), -ang);
      const sign = signMesh(13.5, 1.9, signTexture('KWANGWOON UNIVERSITY', '80주년기념관 · 중앙도서관 CENTRAL LIBRARY', { bg: '#27313d', accent: '#cbd5e1' }));
      sign.position.set(ex + nx * 4.45, gy + 6.9, ez + nz * 4.45);
      sign.rotation.y = Math.atan2(nx, nz);
      worldGroup.add(sign);
      // Wide granite steps down from the forecourt + walkable ramp surface
      for (let s = 0; s < 3; s++) {
        batch.add(
          new THREE.BoxGeometry(14.0, 0.18 * (3 - s) + 1.0, 0.7),
          M.graniteDark,
          V(ex + nx * (4.9 + s * 0.7), gy - 0.5 + 0.09 * (3 - s), ez + nz * (4.9 + s * 0.7)),
          -ang
        );
      }
      extraSurfaces.push({
        type: 'ramp',
        ax: ex + nx * 7.2,
        az: ez + nz * 7.2,
        bx: mx - nx * 0.4,
        bz: mz - nz * 0.4,
        width: 13.0,
        hA: getTerrainHeight(ex + nx * 7.2, ez + nz * 7.2),
        hB: gy + 0.08,
      });
    }
  }

  /* ------------------------------ 화도관 (South Facade Pediment & Open Atrium) ------------------------------ */
  const hwado = buildings.find((b) => b.name === '화도관');
  if (hwado) {
    // South-facing facade toward the central plaza/lawn
    const edge = nearestEdge(hwado.polygon, PLAZA.x, PLAZA.z);
    if (edge) {
      const { mx, mz, nx, nz, ang } = edge;
      const gy = hwado.baseY;
      const tx = Math.cos(ang);
      const tz = Math.sin(ang);
      const ax = mx + nx * 1.2;
      const az = mz + nz * 1.2;
      const atriumH = Math.min(16, hwado.height * 0.76);
      // Solid granite podium plinth flush with 1st-floor lobby
      batch.add(new THREE.BoxGeometry(16.0, 2.8, 4.2), M.granite, V(ax + nx * 0.6, gy - 1.35, az + nz * 0.6), -ang);
      // Wide granite front entrance steps + walkable ramp surface
      for (let s = 0; s < 4; s++) {
        batch.add(
          new THREE.BoxGeometry(12.5, 0.16 * (4 - s) + 1.2, 0.65),
          M.graniteDark,
          V(ax + nx * (2.6 + s * 0.65), gy - 0.6 + 0.08 * (4 - s), az + nz * (2.6 + s * 0.65)),
          -ang
        );
      }
      extraSurfaces.push({
        type: 'ramp',
        ax: ax + nx * 5.2,
        az: az + nz * 5.2,
        bx: mx - nx * 0.4,
        bz: mz - nz * 0.4,
        width: 11.5,
        hA: getTerrainHeight(ax + nx * 5.2, az + nz * 5.2),
        hB: gy + 0.08,
      });
      // Upper glass curtain-wall atrium ABOVE the 4.6m enterable ground-floor portal
      const upperAtriumH = Math.max(4, atriumH - 4.2);
      batch.add(new THREE.BoxGeometry(11.6, upperAtriumH, 1.0), M.atriumBack, V(ax - nx * 0.3, gy + 4.6 + upperAtriumH / 2, az - nz * 0.3), -ang);
      batch.add(new THREE.BoxGeometry(11.4, upperAtriumH, 0.8), M.glass, V(ax + nx * 0.15, gy + 4.6 + upperAtriumH / 2, az + nz * 0.15), -ang);
      // Tall square granite piers flanking the open center entrance
      for (const s of [-6.4, -2.8, 2.8, 6.4]) {
        batch.add(new THREE.BoxGeometry(1.15, atriumH + 1.2, 2.0), M.booth, V(ax + tx * s + nx * 0.45, gy + (atriumH + 1.2) / 2, az + tz * s + nz * 0.45), -ang);
      }
      // Classical granite cornice + clean flat-faced extruded triangular pediment
      batch.add(new THREE.BoxGeometry(15.4, 1.1, 2.5), M.booth, V(ax + nx * 0.45, gy + atriumH + 1.4, az + nz * 0.45), -ang);
      const pedGeo = createPedimentGeometry(15.2, 3.2, 2.2);
      batch.add(pedGeo, M.booth, V(ax + nx * 0.45, gy + atriumH + 1.95, az + nz * 0.45), -ang);
    }

    // ---- 화도관 절벽 석축 옹벽 + 전면 테라스 + 정면 대계단 ----
    // Only built where the real DEM actually drops away south of the terrace. With real elevation the lawn
    // can sit level with or above 화도관's floor; a "cliff" there would be buried and its stairs would dig a pit.
    const hwWallZ = -52.5;
    const hwDrop = meanDrop(hwado.baseY, (t) => [10 + 72 * t, hwWallZ + 4]);
    const hwDeckGap = meanDrop(hwado.baseY, (t) => [10 + 72 * t, hwWallZ - 4.7]);
    if (hwDrop >= MIN_RETAINING_DROP && Math.abs(hwDeckGap) <= MAX_RETAINED_GAP) {
      const cliffRockMat = new THREE.MeshLambertMaterial({ color: '#5b5e63' });
      const wallTopY = hwado.baseY + 0.06;
      const wallZ = hwWallZ;
      const xStart = 10;
      const xEnd = 82;
      const stairX0 = 39;
      const stairX1 = 49;
      // Sheer stepped cliff & dressed-granite retaining wall split cleanly at the central grand staircase
      for (const [xa, xb] of [[xStart, stairX0], [stairX1, xEnd]]) {
        const span = xb - xa;
        const midX = (xa + xb) * 0.5;
        const groundLow = Math.min(getNaturalHeight(xa, wallZ + 4), getNaturalHeight(xb, wallZ + 4)) - 3.5;
        const wH = Math.max(4.5, wallTopY - groundLow);
        // Main sheer granite cliff retaining wall
        batch.add(new THREE.BoxGeometry(span, wH, 1.8), M.granite, V(midX, wallTopY - wH * 0.5, wallZ));
        // Battered dark stone cliff base footing (wider at bottom like a real sheer cliff embankment!)
        batch.add(new THREE.BoxGeometry(span + 0.4, wH * 0.52, 2.8), cliffRockMat, V(midX, groundLow + wH * 0.26, wallZ + 0.6));
        batch.add(new THREE.BoxGeometry(span + 0.2, 0.28, 2.0), M.graniteDark, V(midX, wallTopY + 0.14, wallZ));
        batch.add(new THREE.BoxGeometry(span, 0.08, 0.08), M.rail, V(midX, wallTopY + 1.08, wallZ + 0.72));
        batch.add(new THREE.BoxGeometry(span, 0.05, 0.06), M.rail, V(midX, wallTopY + 0.65, wallZ + 0.72));
        // Heavy stone buttresses + jagged cliff boulders along the lower cliff face
        const buttresses = Math.max(2, Math.floor(span / 5.5));
        for (let k = 0; k <= buttresses; k++) {
          const bx = xa + (span * k) / buttresses;
          batch.add(new THREE.BoxGeometry(0.85, wH, 0.9), M.graniteDark, V(bx, wallTopY - wH * 0.5, wallZ + 1.1));
          batch.add(new THREE.BoxGeometry(1.5, wH * 0.35, 1.4), cliffRockMat, V(bx, groundLow + wH * 0.22, wallZ + 1.8));
          batch.add(new THREE.BoxGeometry(0.08, 0.96, 0.08), M.rail, V(bx, wallTopY + 0.6, wallZ + 0.72));
        }
        extraWalls.push({ type: 'invisible', a: [xa, wallZ + 0.75], b: [xb, wallZ + 0.75], baseY: groundLow, maxY: wallTopY + 1.3 });
      }
      // Paved granite terrace deck between the cliff wall and 화도관 facade
      batch.add(new THREE.BoxGeometry(xEnd - xStart, 0.28, 9.5), M.paving, V((xStart + xEnd) * 0.5, wallTopY - 0.14, wallZ - 4.7));
      extraSurfaces.push({
        type: 'box',
        minX: xStart,
        maxX: xEnd,
        minZ: wallZ - 9.5,
        maxZ: wallZ + 0.5,
        topY: wallTopY,
      });
      // Grand central cliff staircase climbing through the retaining wall only if there is an actual vertical rise
      const stMidX = (stairX0 + stairX1) * 0.5;
      const stW = stairX1 - stairX0;
      const stZBot = wallZ + 10.0;
      const stZTop = wallZ - 0.4;
      const stHBot = getTerrainHeight(stMidX, stZBot);
      const stRise = wallTopY - stHBot;
      const stSteps = Math.max(6, Math.min(28, Math.round(Math.max(Math.abs(stRise) / 0.18, 10))));
      const stRun = (stZBot - stZTop) / stSteps;
      for (let k = 0; k < stSteps; k++) {
        const t = (k + 0.5) / stSteps;
        const sy = stHBot + stRise * ((k + 1) / stSteps);
        const sz = stZBot - (stZBot - stZTop) * t;
        const sh = Math.max(0.5, sy - (Math.min(stHBot, wallTopY) - 3.5));
        batch.add(new THREE.BoxGeometry(stW, sh, stRun + 0.08), M.granite, V(stMidX, (Math.min(stHBot, wallTopY) - 3.5) + sh * 0.5, sz));
        batch.add(new THREE.BoxGeometry(stW - 0.16, 0.03, stRun * 0.9), M.snow, V(stMidX, sy + 0.015, sz));
      }
      extraSurfaces.push({
        type: 'ramp',
        ax: stMidX,
        az: stZBot,
        bx: stMidX,
        bz: stZTop,
        width: stW,
        hA: stHBot,
        hB: wallTopY,
      });
    }
  }

  /* ------------------------------ 80주년기념관(도서관) 하부 상가(광운로변) + 위쪽 언덕 옹벽 ------------------------------ */
  if (library) {
    const libCliffMat = new THREE.MeshLambertMaterial({ color: '#5c6066' });
    const shopGlassMat = new THREE.MeshLambertMaterial({ color: '#93c5fd', transparent: true, opacity: 0.78 });
    const shopInteriorMat = new THREE.MeshBasicMaterial({ color: '#fef3c7' });
    const awningMats = [
      new THREE.MeshLambertMaterial({ color: '#7c2d12' }),
      new THREE.MeshLambertMaterial({ color: '#1e3a5f' }),
      new THREE.MeshLambertMaterial({ color: '#14532d' }),
      new THREE.MeshLambertMaterial({ color: '#6b1d2b' }),
    ];
    const shopLabels = [
      ['CAFE KW', 'COFFEE & BAKERY'],
      ['편의점 24H', 'KWANGWOON MART'],
      ['광운문구 · 서점', 'CAMPUS BOOKSTORE'],
      ['학생 라운지', 'LOUNGE & STUDY'],
    ];
    const podiumY = library.baseY + 0.05;
    const poly = library.polygon;

    for (let i = 0; i < poly.length; i++) {
      const p1 = poly[i];
      const p2 = poly[(i + 1) % poly.length];
      const dx = p2[0] - p1[0];
      const dz = p2[1] - p1[1];
      const len = Math.hypot(dx, dz);
      if (len < 6) continue;
      const mx = (p1[0] + p2[0]) * 0.5;
      const mz = (p1[1] + p2[1]) * 0.5;
      let nx = -dz / len;
      let nz = dx / len;
      if ((mx - library.bounds.cx) * nx + (mz - library.bounds.cz) * nz < 0) {
        nx = -nx;
        nz = -nz;
      }
      const ang = Math.atan2(dz, dx);
      const outX = mx + nx * 4.0;
      const outZ = mz + nz * 4.0;
      const natOut = getNaturalHeight(outX, outZ);
      const isWestStreet = nx < -0.35; // 광운로 방향 (도서관 하부 상가 정면!)

      if (isWestStreet && len >= 20) {
        // ---- 80주년기념관(도서관) 광운로변 1층 도보 아케이드 ----
        // Real Roadview layout facing 광운로:
        // - Ground floor is right at 1F street sidewalk level (NOT buried underground!)
        // - LEFT (north / parking side): solid architectural concrete wall + underground parking entrance
        // - RIGHT (south / campus side): 1F street-level shops + open building main entrance
        // - UPPER MASS: dramatic 3.6m cantilevered overhang jutting out over the 1F sidewalk!
        const streetY = getTerrainHeight(outX, outZ);
        const level1Y = streetY;
        const arcH = 4.4;
        const roofTopY = library.baseY + library.height;
        const overhangH = Math.max(4.5, roofTopY - (level1Y + arcH));
        const overhangMat = new THREE.MeshLambertMaterial({ color: '#d4d8de' });
        const soffitMat = new THREE.MeshLambertMaterial({ color: '#c4c9d0' });
        const parkDarkMat = new THREE.MeshLambertMaterial({ color: '#111827' });
        const parkWarnMat = new THREE.MeshLambertMaterial({ color: '#facc15' });

        // 1) Iconic cantilevered upper building overhang jutting 2.8m out over the 1F sidewalk (flush below roof!)
        const safeOverhangH = Math.max(3.5, roofTopY - (level1Y + arcH) - 0.15);
        batch.add(
          new THREE.BoxGeometry(len - 0.4, safeOverhangH, 3.0),
          overhangMat,
          V(mx + nx * 1.5, level1Y + arcH + safeOverhangH * 0.5, mz + nz * 1.5),
          -ang
        );
        // Clean ceiling soffit under the cantilever
        batch.add(
          new THREE.BoxGeometry(len - 0.6, 0.16, 3.0),
          soffitMat,
          V(mx + nx * 1.5, level1Y + arcH - 0.08, mz + nz * 1.5),
          -ang
        );
        // Paved 1F pedestrian sidewalk running cleanly at street level under the cantilever
        batch.add(
          new THREE.BoxGeometry(len + 1.0, 0.24, 4.4),
          M.paving,
          V(mx + nx * 2.2, level1Y - 0.04, mz + nz * 2.2),
          -ang
        );

        // Determine which end of the edge (p1 -> p2) is NORTH (left when looking from 광운로) vs SOUTH (right)
        const p1IsNorth = p1[1] < p2[1];
        const northPt = p1IsNorth ? p1 : p2;
        const southPt = p1IsNorth ? p2 : p1;
        const sdx = southPt[0] - northPt[0];
        const sdz = southPt[1] - northPt[1];

        // 2) LEFT HALF (t = 0.0 .. 0.46, north side): Solid architectural concrete wall + underground parking entrance!
        const wallEndT = 0.46;
        const wallLen = len * wallEndT;
        const wallMidX = northPt[0] + sdx * (wallEndT * 0.5) + nx * 0.35;
        const wallMidZ = northPt[1] + sdz * (wallEndT * 0.5) + nz * 0.35;
        batch.add(new THREE.BoxGeometry(wallLen, arcH, 0.9), M.granite, V(wallMidX, level1Y + arcH * 0.5, wallMidZ), -ang);
        // Underground parking entrance portal carved into the left/north wall
        const parkX = northPt[0] + sdx * 0.22 + nx * 0.85;
        const parkZ = northPt[1] + sdz * 0.22 + nz * 0.85;
        batch.add(new THREE.BoxGeometry(6.4, 3.1, 0.4), parkDarkMat, V(parkX, level1Y + 1.55, parkZ), -ang);
        batch.add(new THREE.BoxGeometry(6.8, 0.26, 0.55), parkWarnMat, V(parkX, level1Y + 3.22, parkZ), -ang);
        const parkSign = signMesh(4.6, 0.68, signTexture('지하주차장 입구', 'PARKING ENTRANCE · HEIGHT 2.3m', { bg: '#1e293b', fg: '#facc15', subFg: '#e2e8f0', accent: '#facc15' }));
        parkSign.position.set(parkX + nx * 0.3, level1Y + 3.78, parkZ + nz * 0.3);
        parkSign.rotation.y = Math.atan2(nx, nz);
        worldGroup.add(parkSign);

        // 3) RIGHT HALF (t = 0.46 .. 1.0, south side): Street-level 1F shops + main building entrance!
        const shopCount = 3;
        const shopSpanT = 1.0 - wallEndT;
        const bayLen = (len * shopSpanT) / shopCount;
        for (let bi = 0; bi < shopCount; bi++) {
          const tMid = wallEndT + ((bi + 0.5) / shopCount) * shopSpanT;
          const bx = northPt[0] + sdx * tMid + nx * 0.45;
          const bz = northPt[1] + sdz * tMid + nz * 0.45;
          const winW = bayLen - 1.6;
          const winH = 3.2;
          const winY = level1Y + winH * 0.5 + 0.1;
          const isMainEntry = bi === shopCount - 1; // rightmost bay = 1F building main entrance!
          if (isMainEntry) {
            // Open recessed glass entrance vestibule directly at 1F street level
            batch.add(new THREE.BoxGeometry(winW, winH, 0.18), shopGlassMat, V(bx - nx * 0.35, winY, bz - nz * 0.35), -ang);
            batch.add(new THREE.BoxGeometry(winW + 0.5, 0.22, 0.4), M.frame, V(bx, level1Y + winH + 0.22, bz), -ang);
            const entSign = signMesh(Math.min(5.2, winW * 0.78), 0.78, signTexture('80주년기념관 출입구', 'CENTRAL LIBRARY 1F ENTRANCE', { bg: '#14213d', fg: '#ffffff', subFg: '#fde68a', accent: '#38bdf8' }));
            entSign.position.set(bx + nx * 0.28, level1Y + winH + 0.75, bz + nz * 0.28);
            entSign.rotation.y = Math.atan2(nx, nz);
            worldGroup.add(entSign);
          } else {
            // Illuminated 1F street-level commercial shopfront
            batch.add(new THREE.BoxGeometry(winW, winH, 0.15), shopInteriorMat, V(bx - nx * 0.08, winY, bz - nz * 0.08), -ang);
            batch.add(new THREE.BoxGeometry(winW, winH, 0.22), shopGlassMat, V(bx + nx * 0.04, winY, bz + nz * 0.04), -ang);
            batch.add(new THREE.BoxGeometry(winW + 0.4, 0.16, 0.35), M.frame, V(bx + nx * 0.06, level1Y + winH + 0.18, bz + nz * 0.06), -ang);
            batch.add(new THREE.BoxGeometry(winW + 0.4, 0.22, 1.15), awningMats[bi % awningMats.length], V(bx + nx * 0.6, level1Y + winH + 0.32, bz + nz * 0.6), -ang);
            const [title, sub] = shopLabels[bi % shopLabels.length];
            const sSign = signMesh(Math.min(5.0, winW * 0.74), 0.76, signTexture(title, sub, { bg: '#1e293b', fg: '#ffffff', subFg: '#fde68a', accent: '#fbbf24' }));
            sSign.position.set(bx + nx * 0.25, level1Y + winH + 0.82, bz + nz * 0.25);
            sSign.rotation.y = Math.atan2(nx, nz);
            worldGroup.add(sSign);
          }
          // Supporting steel/granite arcade column holding up the cantilevered upper mass
          const colX = northPt[0] + sdx * (wallEndT + ((bi + 1) / shopCount) * shopSpanT) + nx * 3.45;
          const colZ = northPt[1] + sdz * (wallEndT + ((bi + 1) / shopCount) * shopSpanT) + nz * 3.45;
          batch.add(new THREE.BoxGeometry(0.55, arcH, 0.55), M.graniteDark, V(colX, level1Y + arcH * 0.5, colZ), -ang);
        }
        continue;
      }

      if (podiumY - natOut < 1.2) continue;
      const lowY = natOut - 3.5;
      const wH = Math.max(3.5, podiumY - lowY);
      batch.add(new THREE.BoxGeometry(len + 1.2, wH, 4.0), M.granite, V(mx + nx * 2.0, podiumY - wH * 0.5, mz + nz * 2.0), -ang);
      batch.add(new THREE.BoxGeometry(len + 1.6, wH * 0.45, 5.2), libCliffMat, V(mx + nx * 2.4, lowY + wH * 0.225, mz + nz * 2.4), -ang);
      batch.add(new THREE.BoxGeometry(len + 1.4, 0.24, 4.2), M.paving, V(mx + nx * 2.0, podiumY + 0.06, mz + nz * 2.0), -ang);
      const pilCount = Math.max(2, Math.floor(len / 6.5));
      for (let k = 0; k <= pilCount; k++) {
        const t = k / pilCount;
        const bx = p1[0] + dx * t + nx * 4.05;
        const bz = p1[1] + dz * t + nz * 4.05;
        batch.add(new THREE.BoxGeometry(0.75, wH, 0.75), M.graniteDark, V(bx, podiumY - wH * 0.5, bz), -ang);
      }
    }

    // ---- 도서관 건물 위쪽(북측) 언덕 옹벽 (Retaining wall holding back the hillside north of 80주년기념관) ----
    {
      const wallA = [-12, -91];
      const wallB = [16, -98];
      const wdx = wallB[0] - wallA[0];
      const wdz = wallB[1] - wallA[1];
      const wLen = Math.hypot(wdx, wdz);
      const wAng = Math.atan2(wdz, wdx);
      const wMidX = (wallA[0] + wallB[0]) * 0.5;
      const wMidZ = (wallA[1] + wallB[1]) * 0.5;
      const baseY = Math.min(getTerrainHeight(wallA[0], wallA[1]), getTerrainHeight(wallB[0], wallB[1]));
      const wallH = 4.2;
      batch.add(new THREE.BoxGeometry(wLen, wallH + 1.6, 1.3), M.granite, V(wMidX, baseY + (wallH - 1.6) * 0.5, wMidZ), -wAng);
      batch.add(new THREE.BoxGeometry(wLen + 0.2, 0.26, 1.5), M.graniteDark, V(wMidX, baseY + wallH + 0.13, wMidZ), -wAng);
      batch.add(new THREE.BoxGeometry(wLen + 0.1, 0.1, 1.4), M.snow, V(wMidX, baseY + wallH + 0.3, wMidZ), -wAng);
      const pCount = Math.max(3, Math.floor(wLen / 5.5));
      for (let k = 0; k <= pCount; k++) {
        const t = k / pCount;
        batch.add(new THREE.BoxGeometry(0.7, wallH + 1.6, 1.6), M.graniteDark, V(wallA[0] + wdx * t, baseY + (wallH - 1.6) * 0.5, wallA[1] + wdz * t), -wAng);
      }
      extraWalls.push({ type: 'invisible', a: wallA, b: wallB, baseY, maxY: baseY + wallH + 0.5 });
    }
  }

  /* ------------------------------ 비마관 서측 석축 옹벽 (East retaining wall overlooking 광운스퀘어) ------------------------------ */
  const bima = buildings.find((b) => b.name === '비마관');
  if (bima) {
    const wallX = 42.5;
    const topY = bima.baseY + 0.05;
    // Split cleanly around the plaza-to-bima grand staircase (z = 14..24)
    for (const [za, zb] of [[-14, 13.5], [24.5, 48]]) {
      // A retaining wall needs the plaza side (west) to fall away AND the 비마관 side (east) to actually be up at
      // its top; otherwise it would be a free-standing slab on level ground.
      const westDrop = meanDrop(topY, (t) => [wallX - 2, za + (zb - za) * t]);
      const eastGap = meanDrop(topY, (t) => [wallX + 2, za + (zb - za) * t]);
      if (westDrop < MIN_RETAINING_DROP || Math.abs(eastGap) > MAX_RETAINED_GAP) continue;
      const span = zb - za;
      const midZ = (za + zb) * 0.5;
      const lowY = Math.min(getNaturalHeight(wallX - 2, za), getNaturalHeight(wallX - 2, zb)) - 2.0;
      const wH = Math.max(3.0, topY - lowY);
      batch.add(new THREE.BoxGeometry(1.4, wH, span), M.granite, V(wallX, topY - wH * 0.5, midZ));
      batch.add(new THREE.BoxGeometry(1.65, 0.24, span + 0.2), M.graniteDark, V(wallX, topY + 0.12, midZ));
      batch.add(new THREE.BoxGeometry(0.08, 0.08, span), M.rail, V(wallX - 0.55, topY + 1.08, midZ));
      const bCount = Math.max(2, Math.floor(span / 6.5));
      for (let k = 0; k <= bCount; k++) {
        const bz = za + (span * k) / bCount;
        batch.add(new THREE.BoxGeometry(0.55, wH, 0.65), M.graniteDark, V(wallX - 0.85, topY - wH * 0.5, bz));
        batch.add(new THREE.BoxGeometry(0.08, 0.96, 0.08), M.rail, V(wallX - 0.55, topY + 0.6, bz));
      }
      extraWalls.push({ type: 'invisible', a: [wallX - 0.55, za], b: [wallX - 0.55, zb], baseY: lowY, maxY: topY + 1.25 });
    }
  }

  /* ------------------------------ 교내 캠퍼스 디테일 (가로등, 안내판, 정문 셔틀 정류장, 볼라드) ------------------------------ */
  {
    const lampPoleMat = new THREE.MeshLambertMaterial({ color: '#1e293b' });
    const lampBulbMat = new THREE.MeshBasicMaterial({ color: '#fde047' });
    const benchWoodMat = new THREE.MeshLambertMaterial({ color: '#8a5a36' });
    // Avenue streetlamps along main campus walkways (정문 -> 광운스퀘어 -> 도서관 -> 화도관 -> 비마관)
    const avenueLamps = [
      [-64, 52], [-44, 34], [-22, 12], [-18, -8], [4, -18],
      [22, -32], [32, -46], [56, -46], [26, 8], [26, 30],
      [4, 54], [-14, 62], [62, 62], [108, 60], [-88, 28],
    ];
    for (const [lx, lz] of avenueLamps) {
      const ly = getTerrainHeight(lx, lz);
      batch.add(new THREE.CylinderGeometry(0.1, 0.15, 4.8, 8), lampPoleMat, V(lx, ly + 2.4, lz));
      batch.add(new THREE.SphereGeometry(0.32, 8, 8), lampBulbMat, V(lx, ly + 4.9, lz));
    }
    // Campus benches along walkways & library lawn
    const campusBenches = [
      [14, -22, 0.1], [34, -24, -0.1], [22, -52, 0.05], [56, -50, -0.05],
      [-20, 44, 0.3], [12, 46, -0.25], [38, 6, Math.PI / 2], [38, 32, Math.PI / 2],
    ];
    for (const [bx, bz, rot] of campusBenches) {
      const by = getTerrainHeight(bx, bz);
      batch.add(new THREE.BoxGeometry(2.6, 0.14, 0.65), benchWoodMat, V(bx, by + 0.52, bz), rot);
      batch.add(new THREE.BoxGeometry(2.6, 0.42, 0.12), benchWoodMat, V(bx, by + 0.82, bz), rot);
      batch.add(new THREE.BoxGeometry(2.5, 0.08, 0.58), M.snow, V(bx, by + 0.62, bz), rot);
    }
    // Campus map kiosk near 정문 / 광운스퀘어
    const kx = -28, kz = 16;
    const ky = getTerrainHeight(kx, kz);
    batch.add(new THREE.BoxGeometry(2.4, 2.2, 0.25), M.frame, V(kx, ky + 1.3, kz), 0.35);
    const mapSign = signMesh(2.1, 1.4, signTexture('광운대학교 캠퍼스맵', '화도관 · 80주년기념관 · 광운스퀘어 · 노천극장', { bg: '#1e3a5f', accent: '#38bdf8' }));
    mapSign.position.set(kx + Math.sin(0.35) * 0.16, ky + 1.45, kz + Math.cos(0.35) * 0.16);
    mapSign.rotation.y = 0.35;
    worldGroup.add(mapSign);

    // ---- Prism Park 지하 도서관·멀티미디어파크 채광 천창 (Glowing Glass Skylight Cubes on Central Lawn!) ----
    const skylightGlow = new THREE.MeshBasicMaterial({ color: '#fef9c3' });
    const skylightSpots = [
      [18, -36, 5.2, 3.4, 0.1],
      [42, -32, 4.8, 3.2, -0.08],
      [24, -52, 5.0, 3.2, 0.05],
    ];
    for (const [sx, sz, sw, sd, srot] of skylightSpots) {
      const sy = getTerrainHeight(sx, sz);
      batch.add(new THREE.BoxGeometry(sw + 0.5, 0.85, sd + 0.5), M.graniteDark, V(sx, sy + 0.35, sz), srot);
      batch.add(new THREE.BoxGeometry(sw, 0.65, sd), M.frame, V(sx, sy + 1.05, sz), srot);
      batch.add(new THREE.BoxGeometry(sw - 0.3, 0.22, sd - 0.3), skylightGlow, V(sx, sy + 1.25, sz), srot);
      batch.add(new THREE.BoxGeometry(sw - 0.2, 0.08, sd - 0.2), M.glass, V(sx, sy + 1.42, sz), srot);
      extraCovers.push({
        x: sx, z: sz, minY: sy, topY: sy + 1.45,
        minX: sx - sw * 0.52, maxX: sx + sw * 0.52, minZ: sz - sd * 0.52, maxZ: sz + sd * 0.52,
      });
    }
  }

  /* ------------------------------ 광운대학교 노천극장 (Real Semicircular Outdoor Amphitheater behind 새빛관 / beside 비마관) ------------------------------ */
  {
    const { x, z, innerR, tiers, tierDepth, tierRise, startAng, endAng } = AMPHITHEATER;
    const baseCourtY = getTerrainHeight(x, z);
    const amphWoodMat = new THREE.MeshLambertMaterial({ color: '#8f623d' });
    const amphFloodMat = new THREE.MeshBasicMaterial({ color: '#fef08a' });
    const goalNetMat = new THREE.MeshLambertMaterial({ color: '#e2e8f0' });
    const hoopBoardMat = new THREE.MeshLambertMaterial({ color: '#f8fafc' });
    const hoopRimMat = new THREE.MeshLambertMaterial({ color: '#ea580c' });

    // 1) Semicircular 7-tier stepped granite & timber amphitheater stands wrapping the court
    const arcSegs = 28;
    const totalArc = endAng - startAng;
    for (let tIdx = 0; tIdx < tiers; tIdx++) {
      const rMid = innerR + (tIdx + 0.5) * tierDepth;
      const tierTopY = baseCourtY + (tIdx + 1) * tierRise;
      const tierBottomY = baseCourtY - 2.5;
      const tierH = Math.max(0.5, tierTopY - tierBottomY);
      for (let s = 0; s < arcSegs; s++) {
        const a0 = startAng + (s / arcSegs) * totalArc;
        const a1 = startAng + ((s + 1) / arcSegs) * totalArc;
        const am = (a0 + a1) * 0.5;
        const segLen = rMid * (totalArc / arcSegs) + 0.14;
        const sx = x + Math.cos(am) * rMid;
        const sz = z + Math.sin(am) * rMid;
        // Solid granite stand tier
        batch.add(new THREE.BoxGeometry(tierDepth + 0.12, tierH, segLen), M.granite, V(sx, tierBottomY + tierH * 0.5, sz), -am);
        // Warm timber bench seating plank on top of each tier
        batch.add(new THREE.BoxGeometry(tierDepth * 0.62, 0.08, segLen * 0.94), amphWoodMat, V(sx, tierTopY + 0.04, sz), -am);
        // Snow frost edge on the back of each tier
        batch.add(new THREE.BoxGeometry(0.18, 0.05, segLen * 0.95), M.snow, V(sx + Math.cos(am) * (tierDepth * 0.4), tierTopY + 0.025, sz + Math.sin(am) * (tierDepth * 0.4)), -am);
      }
    }

    // 2) Top semicircular retaining wall & dark safety railing behind the highest tier
    const outerR = innerR + tiers * tierDepth + 0.4;
    const topStandY = baseCourtY + tiers * tierRise;
    for (let s = 0; s < arcSegs; s++) {
      const a0 = startAng + (s / arcSegs) * totalArc;
      const a1 = startAng + ((s + 1) / arcSegs) * totalArc;
      const am = (a0 + a1) * 0.5;
      const segLen = outerR * (totalArc / arcSegs) + 0.12;
      const rx = x + Math.cos(am) * outerR;
      const rz = z + Math.sin(am) * outerR;
      batch.add(new THREE.BoxGeometry(0.55, 0.55, segLen), M.graniteDark, V(rx, topStandY + 0.27, rz), -am);
      batch.add(new THREE.BoxGeometry(0.08, 0.08, segLen), M.rail, V(rx, topStandY + 1.15, rz), -am);
      if (s % 2 === 0) batch.add(new THREE.BoxGeometry(0.08, 0.68, 0.08), M.rail, V(rx, topStandY + 0.82, rz));
    }

    // 3) 3 walkable radial stair aisles climbing up through the semicircular stands!
    for (const frac of [0.18, 0.5, 0.82]) {
      const a = startAng + totalArc * frac;
      const ux = Math.cos(a);
      const uz = Math.sin(a);
      extraSurfaces.push({
        type: 'ramp',
        ax: x + ux * (innerR - 0.5),
        az: z + uz * (innerR - 0.5),
        bx: x + ux * (outerR - 0.3),
        bz: z + uz * (outerR - 0.3),
        width: 3.2,
        hA: baseCourtY + 0.05,
        hB: topStandY + 0.05,
      });
    }

    // 4) Amphitheater festival stage deck & lighting truss on the west edge (x = 91, z = -52) facing the stands!
    const stX = x - innerR + 1.5;
    const stZ = z;
    const stY = baseCourtY + 0.65;
    batch.add(new THREE.BoxGeometry(6.5, 1.2, 13.5), M.graniteDark, V(stX, baseCourtY + 0.05, stZ));
    batch.add(new THREE.BoxGeometry(6.2, 0.14, 13.2), amphWoodMat, V(stX, stY + 0.02, stZ));
    extraSurfaces.push({
      type: 'box',
      minX: stX - 3.2, maxX: stX + 3.2, minZ: stZ - 6.7, maxZ: stZ + 6.7,
      topY: stY + 0.08,
    });
    // Twin tall stage lighting towers + overhead truss + warm floodlights + sign
    for (const s of [-1, 1]) {
      batch.add(new THREE.BoxGeometry(0.32, 6.2, 0.32), M.rail, V(stX - 2.4, stY + 3.1, stZ + s * 5.8));
    }
    batch.add(new THREE.BoxGeometry(0.36, 0.36, 12.2), M.rail, V(stX - 2.4, stY + 6.1, stZ));
    for (let li = -4; li <= 4; li++) {
      batch.add(new THREE.BoxGeometry(0.28, 0.24, 0.32), amphFloodMat, V(stX - 2.2, stY + 5.8, stZ + li * 1.3));
    }
    const amphSign = signMesh(9.2, 1.35, signTexture('광운대 노천극장', 'KWANGWOON OUTDOOR AMPHITHEATER', { bg: '#1e293b', fg: '#ffffff', subFg: '#fde68a', accent: '#fbbf24' }));
    amphSign.position.set(stX - 2.15, stY + 6.95, stZ);
    amphSign.rotation.y = Math.PI / 2;
    worldGroup.add(amphSign);

    // 5) Real multi-use court fixtures on the 노천극장 flat floor: 2 basketball hoops + 2 futsal goals
    for (const side of [-1, 1]) {
      const hz = -52 + side * 12.5;
      const hx = 121;
      const hy = getTerrainHeight(hx, hz);
      batch.add(new THREE.BoxGeometry(0.18, 3.4, 0.18), M.rail, V(hx, hy + 1.7, hz));
      batch.add(new THREE.BoxGeometry(1.8, 1.15, 0.1), hoopBoardMat, V(hx, hy + 3.3, hz - side * 0.45));
      batch.add(new THREE.TorusGeometry(0.28, 0.035, 6, 12), hoopRimMat, V(hx, hy + 2.95, hz - side * 0.78), 0, null, new THREE.Euler(Math.PI / 2, 0, 0));
    }
    for (const side of [-1, 1]) {
      const gz = -55 + side * 16.5;
      const gx = 104;
      const gy = getTerrainHeight(gx, gz);
      batch.add(new THREE.BoxGeometry(0.12, 2.2, 0.12), goalNetMat, V(gx - 2.2, gy + 1.1, gz));
      batch.add(new THREE.BoxGeometry(0.12, 2.2, 0.12), goalNetMat, V(gx + 2.2, gy + 1.1, gz));
      batch.add(new THREE.BoxGeometry(4.5, 0.12, 0.12), goalNetMat, V(gx, gy + 2.2, gz));
    }
  }

  // Library lawn garden with crossing paths (on the snow mesh lattice, so it hugs the ground with no lip)
  {
    const lawn = tessellateOnTerrain(LIBRARY_LAWN.polygon, 0.08);
    if (lawn) batch.add(lawn, M.lawn, V(0, 0, 0));
    for (const [[x1, z1], [x2, z2]] of LIBRARY_LAWN.paths) {
      const len = Math.hypot(x2 - x1, z2 - z1);
      const ang = Math.atan2(z2 - z1, x2 - x1);
      const pieces = Math.ceil(len / 3);
      for (let k = 0; k < pieces; k++) {
        const t = (k + 0.5) / pieces;
        const px = x1 + (x2 - x1) * t;
        const pz = z1 + (z2 - z1) * t;
        batch.add(new THREE.BoxGeometry(len / pieces + 0.05, 0.06, 2.4), M.path, V(px, getTerrainHeight(px, pz) + 0.09, pz), -ang);
      }
    }
    // low hedge border
    const poly = LIBRARY_LAWN.polygon;
    for (let i = 0; i < poly.length; i++) {
      const [x1, z1] = poly[i];
      const [x2, z2] = poly[(i + 1) % poly.length];
      const len = Math.hypot(x2 - x1, z2 - z1);
      const ang = Math.atan2(z2 - z1, x2 - x1);
      const pieces = Math.ceil(len / 3);
      for (let k = 0; k < pieces; k++) {
        const t = (k + 0.5) / pieces;
        if (Math.abs(t - 0.5) < 0.08) continue; // gap for paths
        const px = x1 + (x2 - x1) * t;
        const pz = z1 + (z2 - z1) * t;
        batch.add(new THREE.BoxGeometry(len / pieces, 0.6, 0.7), M.shrub, V(px, getTerrainHeight(px, pz) + 0.3, pz), -ang);
        batch.add(new THREE.BoxGeometry(len / pieces, 0.1, 0.75), M.snow, V(px, getTerrainHeight(px, pz) + 0.62, pz), -ang);
      }
    }
  }

  /* ------------------------------ gates (Roadview-accurate modern open Kwangwoon 정문 & 후문) ------------------------------ */
  const gateCreamStone = new THREE.MeshLambertMaterial({ color: '#d4cfc4' });
  const gateBurgundy = new THREE.MeshLambertMaterial({ color: '#6b1d2b' });
  const gateDarkMetal = new THREE.MeshLambertMaterial({ color: '#242b33' });
  const crosswalkMat = new THREE.MeshBasicMaterial({ color: '#f1f5f9', polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -5 });
  const barrierYellow = new THREE.MeshLambertMaterial({ color: '#facc15' });
  const warmGlowMat = new THREE.MeshBasicMaterial({ color: '#fef08a' });

  for (const g of placeGates(outlines)) {
    const ang = g.ang;
    const ux = Math.cos(ang);
    const uz = Math.sin(ang);
    const gy = getTerrainHeight(g.x, g.z);
    const isMain = g.id === 'main';
    // Outward/inward normal perpendicular to gate line
    let nx = -uz;
    let nz = ux;
    // Make (nx, nz) point INTO campus (toward PLAZA)
    if ((PLAZA.x - g.x) * nx + (PLAZA.z - g.z) * nz < 0) {
      nx = -nx;
      nz = -nz;
    }

    if (isMain) {
      // ---- Real Kwangwoon Univ. Open Modern 정문 Entrance Plaza (no fake Greek temple arch!) ----
      // 1) Level paved granite entrance plaza & warm brick-trimmed pedestrian apron
      batch.add(new THREE.BoxGeometry(g.width + 10.0, 0.3, 18.0), M.paving, V(g.x + nx * 3.5, gy + 0.04, g.z + nz * 3.5), -ang);
      batch.add(new THREE.BoxGeometry(g.width + 10.0, 0.34, 1.8), M.pavingWarm, V(g.x - nx * 4.5, gy + 0.05, g.z - nz * 4.5), -ang);

      // 2) Crisp white zebra crosswalk (횡단보도) right across the entrance drive
      for (let stripe = -4; stripe <= 4; stripe++) {
        batch.add(
          new THREE.BoxGeometry(0.65, 0.04, 2.8),
          crosswalkMat,
          V(g.x + ux * stripe * 1.25 - nx * 1.8, gy + 0.21, g.z + uz * stripe * 1.25 - nz * 1.8),
          -ang
        );
      }

      // 3) Flanking modern dark-granite & Kwangwoon-burgundy monument walls (정문 표지석/문주)
      for (const side of [-1, 1]) {
        const px = g.x + ux * side * (g.width * 0.5 + 3.2);
        const pz = g.z + uz * side * (g.width * 0.5 + 3.2);
        // Sculptural stepped granite monument wall
        batch.add(new THREE.BoxGeometry(4.6, 2.6, 1.15), M.graniteDark, V(px, gy + 1.1, pz), -ang);
        batch.add(new THREE.BoxGeometry(4.8, 0.24, 1.3), gateCreamStone, V(px, gy + 2.48, pz), -ang);
        batch.add(new THREE.BoxGeometry(4.6, 0.22, 1.22), gateBurgundy, V(px, gy + 0.28, pz), -ang);
        // Tall slender illuminated architectural pylon + warm crown light
        const pylX = g.x + ux * side * (g.width * 0.5 + 0.95);
        const pylZ = g.z + uz * side * (g.width * 0.5 + 0.95);
        batch.add(new THREE.BoxGeometry(0.75, 5.4, 0.75), gateDarkMetal, V(pylX, gy + 2.7, pylZ), -ang);
        batch.add(new THREE.BoxGeometry(0.18, 4.6, 0.8), gateBurgundy, V(pylX, gy + 2.7, pylZ), -ang);
        batch.add(new THREE.BoxGeometry(0.78, 0.22, 0.78), warmGlowMat, V(pylX, gy + 5.48, pylZ), -ang);

        // Low landscaped granite planter bed with winter evergreens behind each monument wall
        const plX = px + nx * 2.4;
        const plZ = pz + nz * 2.4;
        batch.add(new THREE.BoxGeometry(4.4, 0.65, 2.2), M.granite, V(plX, gy + 0.32, plZ), -ang);
        batch.add(new THREE.BoxGeometry(4.1, 0.1, 1.9), M.snow, V(plX, gy + 0.66, plZ), -ang);
        for (const sOff of [-1.2, 0, 1.2]) {
          batch.add(new THREE.SphereGeometry(0.55, 8, 6), M.shrub, V(plX + ux * sOff, gy + 0.95, plZ + uz * sOff));
          batch.add(new THREE.SphereGeometry(0.42, 8, 6), M.snow, V(plX + ux * sOff, gy + 1.22, plZ + uz * sOff));
        }

        // Granite pedestrian safety bollards along the curb edge
        for (let bi = 0; bi < 3; bi++) {
          const bx = g.x + ux * side * (g.width * 0.5 - 0.3) + nx * (1.2 + bi * 2.6);
          const bz = g.z + uz * side * (g.width * 0.5 - 0.3) + nz * (1.2 + bi * 2.6);
          batch.add(new THREE.CylinderGeometry(0.14, 0.16, 0.85, 10), gateDarkMetal, V(bx, gy + 0.45, bz));
          batch.add(new THREE.CylinderGeometry(0.145, 0.145, 0.08, 10), warmGlowMat, V(bx, gy + 0.78, bz));
        }

        extraCovers.push({ x: px, z: pz, topY: gy + 2.6, minX: px - 2.2, maxX: px + 2.2, minZ: pz - 1.2, maxZ: pz + 1.2 });
      }

      // 4) Iconic Kwangwoon University entrance monument sign facing 광운로 (front of left & right monument walls)
      const mainTex = signTexture('광운대학교', 'KWANGWOON UNIVERSITY · 정문', { bg: '#2b131b', fg: '#ffffff', subFg: '#fde68a', accent: '#c9a227' });
      for (const side of [-1, 1]) {
        const px = g.x + ux * side * (g.width * 0.5 + 3.2);
        const pz = g.z + uz * side * (g.width * 0.5 + 3.2);
        const sign = signMesh(4.1, 1.35, mainTex);
        sign.position.set(px - nx * 0.62, gy + 1.4, pz - nz * 0.62);
        sign.rotation.y = Math.atan2(-nx, -nz);
        worldGroup.add(sign);
      }

      // 5) Compact modern glass security booth (경비실) + open parking barrier arm on the right side
      const bx = g.x + ux * (g.width * 0.5 + 1.6) + nx * 4.8;
      const bz = g.z + uz * (g.width * 0.5 + 1.6) + nz * 4.8;
      batch.add(new THREE.BoxGeometry(2.6, 2.7, 2.4), gateDarkMetal, V(bx, gy + 1.35, bz), -ang);
      batch.add(new THREE.BoxGeometry(2.45, 1.15, 2.5), M.glass, V(bx, gy + 1.75, bz), -ang);
      batch.add(new THREE.BoxGeometry(3.2, 0.22, 3.0), gateCreamStone, V(bx, gy + 2.8, bz), -ang);
      // Barrier gate post & raised yellow arm
      const armX = g.x + ux * (g.width * 0.5 - 0.1) + nx * 4.8;
      const armZ = g.z + uz * (g.width * 0.5 - 0.1) + nz * 4.8;
      batch.add(new THREE.BoxGeometry(0.45, 1.05, 0.45), barrierYellow, V(armX, gy + 0.55, armZ), -ang);
      batch.add(new THREE.BoxGeometry(0.08, 3.4, 0.08), barrierYellow, V(armX - ux * 0.25, gy + 2.4, armZ - uz * 0.25), -ang);
      extraCovers.push({ x: bx, z: bz, topY: gy + 2.9, minX: bx - 1.4, maxX: bx + 1.4, minZ: bz - 1.4, maxZ: bz + 1.4 });
    } else {
      // ---- 후문 (Back Gate) ----
      for (let s = -2; s <= 4; s++) {
        const rx = g.x + nx * s * 3.0;
        const rz = g.z + nz * s * 3.0;
        const ry = getTerrainHeight(rx, rz);
        batch.add(new THREE.BoxGeometry(g.width + 2.4, 0.24, 3.2), M.paving, V(rx, ry + 0.08, rz), -ang);
      }
      for (const side of [-1, 1]) {
        const px = g.x + ux * side * (g.width / 2 + 1.0);
        const pz = g.z + uz * side * (g.width / 2 + 1.0);
        const py = getTerrainHeight(px, pz);
        batch.add(new THREE.BoxGeometry(1.7, 7.0, 1.7), M.gateStone, V(px, py + 2.1, pz), -ang);
        batch.add(new THREE.BoxGeometry(1.9, 0.3, 1.9), M.graniteDark, V(px, py + 5.75, pz), -ang);
        batch.add(new THREE.BoxGeometry(1.8, 0.12, 1.8), M.snow, V(px, py + 5.96, pz), -ang);
        extraCovers.push({ x: px, z: pz, topY: py + 6.0, minX: px - 1.2, maxX: px + 1.2, minZ: pz - 1.2, maxZ: pz + 1.2 });
      }
      const beamY = gy + 6.4;
      batch.add(new THREE.BoxGeometry(g.width + 4.8, 1.1, 1.6), M.frame, V(g.x, beamY, g.z), -ang);
      const tex = signTexture(g.label, g.sub, { bg: '#7a1f2b', fg: '#ffffff', subFg: '#fde68a', accent: '#fbbf24' });
      for (const s of [1, -1]) {
        const sign = signMesh(g.width + 2.8, 1.0, tex);
        sign.position.set(g.x - uz * 0.84 * s, beamY, g.z + ux * 0.84 * s);
        sign.rotation.y = -ang + (s > 0 ? 0 : Math.PI);
        worldGroup.add(sign);
      }
    }
  }

  /* ------------------------------ building entrances (OSM) ------------------------------ */
  for (const [ex, ez] of ENTRANCES) {
    let best = null;
    for (const b of buildings) {
      const e = nearestEdge(b.polygon, ex, ez);
      if (e && (!best || e.dist < best.dist)) best = { ...e, b };
    }
    if (!best || best.dist > 8) continue;
    const { mx, mz, nx, nz, ang } = projectOnEdge(best, ex, ez);
    // Align entrance cleanly with the building's graded pad level (never buried in slopes)
    const gy = Math.max(best.b.baseY, getTerrainHeight(mx + nx * 1.5, mz + nz * 1.5));
    // glass doors on the facade
    batch.add(new THREE.BoxGeometry(4.2, 3.0, 0.25), M.glass, V(mx + nx * 0.15, gy + 1.5, mz + nz * 0.15), -ang);
    batch.add(new THREE.BoxGeometry(0.12, 3.0, 0.3), M.frame, V(mx + nx * 0.17, gy + 1.5, mz + nz * 0.17), -ang);
    // canopy
    batch.add(new THREE.BoxGeometry(5.5, 0.28, 2.8), M.frame, V(mx + nx * 1.4, gy + 3.5, mz + nz * 1.4), -ang);
    batch.add(new THREE.BoxGeometry(5.5, 0.08, 2.8), M.snow, V(mx + nx * 1.4, gy + 3.68, mz + nz * 1.4), -ang);
    // three low steps up to the door
    for (let s = 0; s < 3; s++) {
      batch.add(new THREE.BoxGeometry(5.0, 0.16 * (3 - s), 0.45), M.granite, V(mx + nx * (0.5 + s * 0.45), gy + 0.08 * (3 - s), mz + nz * (0.5 + s * 0.45)), -ang);
    }
  }

  return { extraWalls, extraCovers, extraSurfaces };
}

/* ------------------------------ helpers ------------------------------ */

function nearestEdge(poly, px, pz) {
  let best = null;
  for (let i = 0; i < poly.length; i++) {
    const [x1, z1] = poly[i];
    const [x2, z2] = poly[(i + 1) % poly.length];
    const dx = x2 - x1;
    const dz = z2 - z1;
    const len = Math.hypot(dx, dz);
    if (len < 4) continue;
    let t = ((px - x1) * dx + (pz - z1) * dz) / (len * len);
    t = Math.max(0.1, Math.min(0.9, t));
    const cx = x1 + dx * t;
    const cz = z1 + dz * t;
    const dist = Math.hypot(px - cx, pz - cz);
    if (!best || dist < best.dist) best = { dist, x1, z1, x2, z2, len, t };
  }
  if (!best) return null;
  return projectOnEdge(best, px, pz, poly);
}

function projectOnEdge(e, px, pz, poly = null) {
  const dx = e.x2 - e.x1;
  const dz = e.z2 - e.z1;
  const len = Math.hypot(dx, dz);
  let t = ((px - e.x1) * dx + (pz - e.z1) * dz) / (len * len);
  t = Math.max(0.15, Math.min(0.85, t));
  const mx = e.x1 + dx * t;
  const mz = e.z1 + dz * t;
  // outward normal: points toward the query point side
  let nx = -dz / len;
  let nz = dx / len;
  if ((px - mx) * nx + (pz - mz) * nz < 0) {
    nx = -nx;
    nz = -nz;
  }
  return { ...e, mx, mz, nx, nz, ang: Math.atan2(dz, dx) };
}

function nearestRoadDir(roads, px, pz) {
  let best = null;
  for (const r of roads || []) {
    for (let i = 0; i < r.points.length - 1; i++) {
      const [x1, z1] = r.points[i];
      const [x2, z2] = r.points[i + 1];
      const dx = x2 - x1;
      const dz = z2 - z1;
      const L = dx * dx + dz * dz;
      if (L < 1) continue;
      const t = Math.max(0, Math.min(1, ((px - x1) * dx + (pz - z1) * dz) / L));
      const d = Math.hypot(px - x1 - dx * t, pz - z1 - dz * t);
      if (!best || d < best.d) best = { d, ang: Math.atan2(dz, dx) };
    }
  }
  return best && best.d < 25 ? best : null;
}

/** Grid-tessellated polygon whose vertices sit on the terrain (+offset). */
function tessellateOnTerrain(polygon, offset) {
  const pos = terrainPatchPositions(polygon, offset);
  if (!pos.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}
