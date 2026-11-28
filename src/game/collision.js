/**
 * Shared 3D-aware world collision:
 * - Exact circle-vs-polygon building footprints (with 3D rooftop standing & enterable 1st-floor interiors)
 * - Walkable 3D surfaces (stair flights / ramps, landings, entrance steps, interior floors, rooftops)
 * - 3D wall segments (enterable building perimeter walls with doorway gaps, stair railings)
 * - 3D tactical cover boxes (ground, indoor furniture, rooftop HVAC/crates)
 * - Campus fences
 */
import { MAX_STEP_UP } from '../map/terrain.js';

export const PLAYER_RADIUS = 0.72;
const PLAYER_HEIGHT = 1.75;

export function pointInPolygon(x, z, polygon) {
  let inside = false;
  const n = polygon.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = polygon[i][0], zi = polygon[i][1];
    const xj = polygon[j][0], zj = polygon[j][1];
    const intersect = zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function distToSegment(px, pz, a, b) {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const lenSq = dx * dx + dz * dz;
  let t = lenSq > 1e-9 ? ((px - a[0]) * dx + (pz - a[1]) * dz) / lenSq : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(px - (a[0] + dx * t), pz - (a[1] + dz * t));
}

function closestPointOnSegment(px, pz, a, b) {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const lenSq = dx * dx + dz * dz;
  let t = lenSq > 1e-9 ? ((px - a[0]) * dx + (pz - a[1]) * dz) / lenSq : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const cx = a[0] + dx * t;
  const cz = a[1] + dz * t;
  return { dist: Math.hypot(px - cx, pz - cz), cx, cz };
}

function closestPointOnPolygonEdge(px, pz, polygon) {
  let bestDist = Infinity;
  let bestX = px;
  let bestZ = pz;
  const n = polygon.length;
  for (let i = 0; i < n; i++) {
    const a = polygon[i];
    const b = polygon[(i + 1) % n];
    const res = closestPointOnSegment(px, pz, a, b);
    if (res.dist < bestDist) {
      bestDist = res.dist;
      bestX = res.cx;
      bestZ = res.cz;
    }
  }
  return { dist: bestDist, cx: bestX, cz: bestZ };
}

function circleIntersectsPolygon(x, z, r, polygon) {
  if (pointInPolygon(x, z, polygon)) return true;
  const n = polygon.length;
  for (let i = 0; i < n; i++) {
    const a = polygon[i];
    const b = polygon[(i + 1) % n];
    if (distToSegment(x, z, a, b) < r) return true;
  }
  return false;
}

export function createCollisionWorld({
  buildings = [],
  covers = [],
  fences = [],
  walls = [],
  surfaces = [],
  ladders = [],
}) {
  // Pre-compute bounds for fences
  const fenceList = fences.map((f) => ({
    ...f,
    minX: Math.min(f.a[0], f.b[0]),
    maxX: Math.max(f.a[0], f.b[0]),
    minZ: Math.min(f.a[1], f.b[1]),
    maxZ: Math.max(f.a[1], f.b[1]),
  }));

  // Pre-compute bounds for 3D walls (enterable building walls, interior partitions, stair railings)
  const wallList = walls.map((w) => {
    const halfT = (w.thick || 0.5) * 0.5;
    return {
      ...w,
      halfT,
      minX: Math.min(w.a[0], w.b[0]) - halfT,
      maxX: Math.max(w.a[0], w.b[0]) + halfT,
      minZ: Math.min(w.a[1], w.b[1]) - halfT,
      maxZ: Math.max(w.a[1], w.b[1]) + halfT,
      minY: w.minY ?? -500,
      maxY: w.maxY ?? 500,
    };
  });

  // Pre-compute bounds for walkable 3D surfaces (ramps/stairs, oriented landings, axis boxes)
  const surfaceList = surfaces.map((s) => {
    if (s.type === 'ramp') {
      const dx = s.bx - s.ax;
      const dz = s.bz - s.az;
      const len = Math.hypot(dx, dz) || 1;
      const ux = dx / len;
      const uz = dz / len;
      const hw = s.halfW ?? (s.width || 2.4) * 0.5;
      const pad = hw + 0.6;
      return {
        ...s,
        ux,
        uz,
        len,
        halfW: hw,
        minX: Math.min(s.ax, s.bx) - pad,
        maxX: Math.max(s.ax, s.bx) + pad,
        minZ: Math.min(s.az, s.bz) - pad,
        maxZ: Math.max(s.az, s.bz) + pad,
      };
    }
    if (s.type === 'obox') {
      const pad = Math.hypot(s.halfL, s.halfW) + 0.2;
      return {
        ...s,
        minX: s.cx - pad,
        maxX: s.cx + pad,
        minZ: s.cz - pad,
        maxZ: s.cz + pad,
      };
    }
    return s;
  });

  function buildingAt(x, z, r = PLAYER_RADIUS) {
    for (let i = 0; i < buildings.length; i++) {
      const b = buildings[i];
      if (b.destroyed) continue;
      const { minX, maxX, minZ, maxZ } = b.bounds;
      if (x < minX - r || x > maxX + r || z < minZ - r || z > maxZ + r) continue;
      if (circleIntersectsPolygon(x, z, r, b.polygon)) return b;
    }
    return null;
  }

  /** Returns the highest building roof elevation at (x, z), or -Infinity if not over a building. */
  function getRoofHeight(x, z, r = 0.25) {
    let best = -Infinity;
    for (let i = 0; i < buildings.length; i++) {
      const b = buildings[i];
      if (b.destroyed) continue;
      const { minX, maxX, minZ, maxZ } = b.bounds;
      if (x < minX - r || x > maxX + r || z < minZ - r || z > maxZ + r) continue;
      if (circleIntersectsPolygon(x, z, r, b.polygon)) {
        const roofY = b.baseY + b.height;
        if (roofY > best) best = roofY;
      }
    }
    return best;
  }

  /**
   * Returns the highest walkable support surface at (x, z) reachable from `feetY`
   * (includes baseGroundY, stairs/ramps, landings, enterable 1st-floor interiors, and building rooftops).
   */
  function getSurfaceHeight(x, feetY, z, baseGroundY) {
    let best = baseGroundY;
    const stepLimit = feetY + MAX_STEP_UP + 0.22;

    // 1. Walkable stairs, ramps, and landings
    for (let i = 0; i < surfaceList.length; i++) {
      const s = surfaceList[i];
      if (x < s.minX || x > s.maxX || z < s.minZ || z > s.maxZ) continue;
      let sy = -Infinity;
      if (s.type === 'ramp') {
        const rx = x - s.ax;
        const rz = z - s.az;
        const along = rx * s.ux + rz * s.uz;
        const across = -rx * s.uz + rz * s.ux;
        if (along < -0.35 || along > s.len + 0.35 || Math.abs(across) > s.halfW + 0.2) continue;
        const t = Math.max(0, Math.min(1, along / s.len));
        sy = s.hA + (s.hB - s.hA) * t;
      } else if (s.type === 'obox') {
        const rx = x - s.cx;
        const rz = z - s.cz;
        const along = rx * s.ux + rz * s.uz;
        const across = -rx * s.uz + rz * s.ux;
        if (Math.abs(along) > s.halfL + 0.15 || Math.abs(across) > s.halfW + 0.15) continue;
        sy = s.topY;
      } else if (s.type === 'box') {
        if (x < s.minX || x > s.maxX || z < s.minZ || z > s.maxZ) continue;
        sy = s.topY;
      }
      if (sy > best && sy <= stepLimit) best = sy;
    }

    // 2. Building rooftops & enterable 1st-floor interiors
    for (let i = 0; i < buildings.length; i++) {
      const b = buildings[i];
      if (b.destroyed) continue;
      const { minX, maxX, minZ, maxZ } = b.bounds;
      if (x < minX - 0.35 || x > maxX + 0.35 || z < minZ - 0.35 || z > maxZ + 0.35) continue;
      if (!circleIntersectsPolygon(x, z, 0.35, b.polygon)) continue;

      const roofY = b.baseY + b.height;
      if (roofY > best && roofY <= stepLimit) {
        best = roofY;
      }
      if (b.enterable && b.floorY !== undefined && b.floorY > best && b.floorY <= stepLimit) {
        best = b.floorY;
      }
    }

    return best;
  }

  /** Checks if a 3D point (e.g. airborne player or projectile) is inside a solid building volume. */
  function buildingAt3D(x, feetY, z, r = PLAYER_RADIUS) {
    for (let i = 0; i < buildings.length; i++) {
      const b = buildings[i];
      if (b.destroyed) continue;
      const roofY = b.baseY + b.height;
      // Standing or gliding on/above the roof -> NOT blocked!
      if (feetY >= roofY - 0.55) continue;
      // Inside enterable 1st-floor lobby -> perimeter walls handle collision, not solid volume!
      if (b.enterable && b.ceilingY !== undefined && feetY + 0.2 < b.ceilingY - 0.4) continue;
      const { minX, maxX, minZ, maxZ } = b.bounds;
      if (x < minX - r || x > maxX + r || z < minZ - r || z > maxZ + r) continue;
      if (circleIntersectsPolygon(x, z, r, b.polygon)) return b;
    }
    return null;
  }

  /** 2D-only blocked check (kept for bots/snowmen/spawn placement on ground). */
  function isBlocked(x, z, r = PLAYER_RADIUS) {
    for (let i = 0; i < covers.length; i++) {
      const c = covers[i];
      if (c.isRooftop) continue;
      if (x >= c.minX - r && x <= c.maxX + r && z >= c.minZ - r && z <= c.maxZ + r) return true;
    }
    for (let i = 0; i < fenceList.length; i++) {
      const f = fenceList[i];
      if (x < f.minX - r - 0.3 || x > f.maxX + r + 0.3 || z < f.minZ - r - 0.3 || z > f.maxZ + r + 0.3) continue;
      if (distToSegment(x, z, f.a, f.b) < r + 0.18) return true;
    }
    return !!buildingAt(x, z, r);
  }

  /** 3D-aware blocked check for the player (respects rooftops, enterable building walls, and 3D cover heights). */
  function isBlockedAt(x, feetY, z, r = PLAYER_RADIUS) {
    const headY = feetY + PLAYER_HEIGHT;

    // 1. 3D covers (ground props, interior furniture/pillars, rooftop HVAC/crates)
    for (let i = 0; i < covers.length; i++) {
      const c = covers[i];
      const cMinY = c.minY ?? -500;
      const cTopY = c.topY ?? 500;
      if (feetY >= cTopY - 0.35 || headY <= cMinY + 0.15) continue;
      if (x >= c.minX - r && x <= c.maxX + r && z >= c.minZ - r && z <= c.maxZ + r) return true;
    }

    // 2. 3D walls (enterable building perimeter walls with doorway gaps, stair cheek walls/railings)
    for (let i = 0; i < wallList.length; i++) {
      const w = wallList[i];
      if (feetY >= w.maxY - 0.25 || headY <= w.minY + 0.1) continue;
      if (x < w.minX - r || x > w.maxX + r || z < w.minZ - r || z > w.maxZ + r) continue;
      if (distToSegment(x, z, w.a, w.b) < r + w.halfT) return true;
    }

    // 3. Ground fences (only block near fence elevation, never when standing on high roofs)
    for (let i = 0; i < fenceList.length; i++) {
      const f = fenceList[i];
      if (f.maxY !== undefined && feetY >= f.maxY - 0.2) continue;
      if (x < f.minX - r - 0.3 || x > f.maxX + r + 0.3 || z < f.minZ - r - 0.3 || z > f.maxZ + r + 0.3) continue;
      // Ignore ground-level fences if player is high above them (e.g. on a roof)
      if (f.maxY === undefined && f.baseY !== undefined && feetY > f.baseY + 2.4) continue;
      if (distToSegment(x, z, f.a, f.b) < r + 0.18) return true;
    }

    // 4. Solid building volumes (allows rooftops & enterable 1st floors)
    return !!buildingAt3D(x, feetY, z, r);
  }

  /** Push (x, z) out of any overlapping solid building (2D, for legacy ground spawns). */
  function resolvePosition(x, z, r = PLAYER_RADIUS) {
    let px = x;
    let pz = z;
    for (let iter = 0; iter < 4; iter++) {
      let pushed = false;
      for (let i = 0; i < buildings.length; i++) {
        const b = buildings[i];
        if (b.destroyed) continue;
        const { minX, maxX, minZ, maxZ } = b.bounds;
        if (px < minX - r || px > maxX + r || pz < minZ - r || pz > maxZ + r) continue;
        const inside = pointInPolygon(px, pz, b.polygon);
        const edge = closestPointOnPolygonEdge(px, pz, b.polygon);
        if (inside || edge.dist < r) {
          let nx = px - edge.cx;
          let nz = pz - edge.cz;
          let d = Math.hypot(nx, nz);
          if (d < 1e-6) {
            nx = px - b.bounds.cx;
            nz = pz - b.bounds.cz;
            d = Math.hypot(nx, nz) || 1;
          }
          nx /= d;
          nz /= d;
          if (inside) {
            px = edge.cx - nx * (r + 0.04);
            pz = edge.cz - nz * (r + 0.04);
            if (pointInPolygon(px, pz, b.polygon)) {
              px = edge.cx + nx * (r + 0.04);
              pz = edge.cz + nz * (r + 0.04);
            }
          } else {
            px = edge.cx + nx * (r + 0.02);
            pz = edge.cz + nz * (r + 0.02);
          }
          pushed = true;
        }
      }
      if (!pushed) break;
    }
    if (isBlocked(px, pz, r * 0.9)) {
      return findFreeSpot(px, pz, r, 30);
    }
    return [px, pz];
  }

  /** Push (x, z) out of solid obstacles at `feetY` without ejecting from roofs or enterable interiors. */
  function resolvePosition3D(x, feetY, z, r = PLAYER_RADIUS) {
    let px = x;
    let pz = z;
    const headY = feetY + PLAYER_HEIGHT;
    for (let iter = 0; iter < 4; iter++) {
      let pushed = false;
      // Push out of 3D walls
      for (let i = 0; i < wallList.length; i++) {
        const w = wallList[i];
        if (feetY >= w.maxY - 0.25 || headY <= w.minY + 0.1) continue;
        if (px < w.minX - r || px > w.maxX + r || pz < w.minZ - r || pz > w.maxZ + r) continue;
        const c = closestPointOnSegment(px, pz, w.a, w.b);
        const minD = r + w.halfT;
        if (c.dist < minD) {
          let nx = px - c.cx;
          let nz = pz - c.cz;
          let d = Math.hypot(nx, nz);
          if (d < 1e-5) {
            const dx = w.b[0] - w.a[0];
            const dz = w.b[1] - w.a[1];
            const l = Math.hypot(dx, dz) || 1;
            nx = -dz / l;
            nz = dx / l;
          } else {
            nx /= d;
            nz /= d;
          }
          px = c.cx + nx * (minD + 0.02);
          pz = c.cz + nz * (minD + 0.02);
          pushed = true;
        }
      }
      // Push out of solid (non-roof, non-enterable-lobby) building volumes
      const hitB = buildingAt3D(px, feetY, pz, r);
      if (hitB) {
        const inside = pointInPolygon(px, pz, hitB.polygon);
        const edge = closestPointOnPolygonEdge(px, pz, hitB.polygon);
        let nx = px - edge.cx;
        let nz = pz - edge.cz;
        let d = Math.hypot(nx, nz);
        if (d < 1e-6) {
          nx = px - hitB.bounds.cx;
          nz = pz - hitB.bounds.cz;
          d = Math.hypot(nx, nz) || 1;
        }
        nx /= d;
        nz /= d;
        if (inside) {
          px = edge.cx - nx * (r + 0.04);
          pz = edge.cz - nz * (r + 0.04);
          if (pointInPolygon(px, pz, hitB.polygon)) {
            px = edge.cx + nx * (r + 0.04);
            pz = edge.cz + nz * (r + 0.04);
          }
        } else {
          px = edge.cx + nx * (r + 0.02);
          pz = edge.cz + nz * (r + 0.02);
        }
        pushed = true;
      }
      if (!pushed) break;
    }
    return [px, pz];
  }

  /** Sub-stepped 2D circle movement (used by AI bots & snowmen). */
  function moveCircle(x, z, dx, dz, r = PLAYER_RADIUS, canStepFn = null) {
    const totalDist = Math.hypot(dx, dz);
    if (totalDist < 1e-6) return [x, z];
    const maxStep = 0.25;
    const steps = Math.max(1, Math.ceil(totalDist / maxStep));
    const sx = dx / steps;
    const sz = dz / steps;

    let cx = x;
    let cz = z;
    const ok = (nx, nz) => !isBlocked(nx, nz, r) && (!canStepFn || canStepFn(nx, nz));

    for (let s = 0; s < steps; s++) {
      const nx = cx + sx;
      const nz = cz + sz;
      if (ok(nx, nz)) {
        cx = nx;
        cz = nz;
        continue;
      }
      const hitB = buildingAt(nx, nz, r);
      let slid = false;
      if (hitB) {
        const edge = closestPointOnPolygonEdge(nx, nz, hitB.polygon);
        let enx = nx - edge.cx;
        let enz = nz - edge.cz;
        const ed = Math.hypot(enx, enz);
        if (ed > 1e-5) {
          enx /= ed;
          enz /= ed;
          const tx = -enz;
          const tz = enx;
          const dot = sx * tx + sz * tz;
          const slx = cx + tx * dot;
          const slz = cz + tz * dot;
          if (ok(slx, slz)) {
            cx = slx;
            cz = slz;
            slid = true;
          }
        }
      }
      if (!slid) {
        if (ok(cx + sx, cz)) cx += sx;
        else if (ok(cx, cz + sz)) cz += sz;
      }
    }
    return [cx, cz];
  }

  /**
   * Sub-stepped 3D circle movement with smooth wall sliding along angled walls & buildings.
   * Respects rooftops, stairways, and enterable building interiors.
   */
  function moveCircle3D(x, feetY, z, dx, dz, r = PLAYER_RADIUS, canStepFn = null) {
    const totalDist = Math.hypot(dx, dz);
    if (totalDist < 1e-6) return [x, z];
    const maxStep = 0.22;
    const steps = Math.max(1, Math.ceil(totalDist / maxStep));
    const sx = dx / steps;
    const sz = dz / steps;

    let cx = x;
    let cz = z;
    const headY = feetY + PLAYER_HEIGHT;
    const ok = (nx, nz) => !isBlockedAt(nx, feetY, nz, r) && (!canStepFn || canStepFn(nx, nz));

    for (let s = 0; s < steps; s++) {
      const nx = cx + sx;
      const nz = cz + sz;
      if (ok(nx, nz)) {
        cx = nx;
        cz = nz;
        continue;
      }
      let slid = false;
      // Try sliding along a hit 3D wall tangent first (smooth sliding in hallways & doorways)
      for (let i = 0; i < wallList.length; i++) {
        const w = wallList[i];
        if (feetY >= w.maxY - 0.25 || headY <= w.minY + 0.1) continue;
        if (nx < w.minX - r || nx > w.maxX + r || nz < w.minZ - r || nz > w.maxZ + r) continue;
        const c = closestPointOnSegment(nx, nz, w.a, w.b);
        if (c.dist < r + w.halfT) {
          const wdx = w.b[0] - w.a[0];
          const wdz = w.b[1] - w.a[1];
          const wl = Math.hypot(wdx, wdz);
          if (wl > 1e-5) {
            const tx = wdx / wl;
            const tz = wdz / wl;
            const dot = sx * tx + sz * tz;
            const slx = cx + tx * dot;
            const slz = cz + tz * dot;
            if (ok(slx, slz)) {
              cx = slx;
              cz = slz;
              slid = true;
            }
          }
          break;
        }
      }
      if (!slid) {
        const hitB = buildingAt3D(nx, feetY, nz, r);
        if (hitB) {
          const edge = closestPointOnPolygonEdge(nx, nz, hitB.polygon);
          let enx = nx - edge.cx;
          let enz = nz - edge.cz;
          const ed = Math.hypot(enx, enz);
          if (ed > 1e-5) {
            enx /= ed;
            enz /= ed;
            const tx = -enz;
            const tz = enx;
            const dot = sx * tx + sz * tz;
            const slx = cx + tx * dot;
            const slz = cz + tz * dot;
            if (ok(slx, slz)) {
              cx = slx;
              cz = slz;
              slid = true;
            }
          }
        }
      }
      if (!slid) {
        if (ok(cx + sx, cz)) cx += sx;
        else if (ok(cx, cz + sz)) cz += sz;
      }
    }
    return [cx, cz];
  }

  function pointHitsSolid(x, y, z, groundY) {
    // 3D walls (enterable building walls & interior partitions)
    for (let i = 0; i < wallList.length; i++) {
      const w = wallList[i];
      if (y < w.minY || y > w.maxY) continue;
      if (x < w.minX - 0.12 || x > w.maxX + 0.12 || z < w.minZ - 0.12 || z > w.maxZ + 0.12) continue;
      if (distToSegment(x, z, w.a, w.b) < w.halfT + 0.12) return true;
    }
    // Buildings (respecting enterable 1st-floor interiors!)
    for (let i = 0; i < buildings.length; i++) {
      const b = buildings[i];
      if (b.destroyed) continue;
      if (y > b.baseY + b.height) continue;
      if (b.enterable && b.ceilingY !== undefined && y < b.ceilingY - 0.08 && y > b.baseY - 0.2) continue;
      const { minX, maxX, minZ, maxZ } = b.bounds;
      if (x < minX - 0.12 || x > maxX + 0.12 || z < minZ - 0.12 || z > maxZ + 0.12) continue;
      if (circleIntersectsPolygon(x, z, 0.12, b.polygon)) return true;
    }
    // 3D covers
    for (let i = 0; i < covers.length; i++) {
      const c = covers[i];
      const cMinY = c.minY ?? -500;
      if (x >= c.minX && x <= c.maxX && z >= c.minZ && z <= c.maxZ && y >= cMinY && y <= c.topY) return true;
    }
    // Fences
    for (let i = 0; i < fenceList.length; i++) {
      const f = fenceList[i];
      if (x < f.minX - 0.4 || x > f.maxX + 0.4 || z < f.minZ - 0.4 || z > f.maxZ + 0.4) continue;
      if (y - groundY < 0.75 && distToSegment(x, z, f.a, f.b) < 0.3) return true;
    }
    return false;
  }

  /** Is a projectile segment (prev -> cur) or point inside a building, wall, cover, or fence base? */
  function projectileHit(x, y, z, groundY, prevX, prevY, prevZ) {
    if (prevX !== undefined) {
      const dist = Math.hypot(x - prevX, y - prevY, z - prevZ);
      const steps = Math.min(12, Math.max(1, Math.ceil(dist / 0.7)));
      for (let s = 1; s <= steps; s++) {
        const t = s / steps;
        const sx = prevX + (x - prevX) * t;
        const sy = prevY + (y - prevY) * t;
        const sz = prevZ + (z - prevZ) * t;
        if (pointHitsSolid(sx, sy, sz, groundY)) return true;
      }
      return false;
    }
    return pointHitsSolid(x, y, z, groundY);
  }

  /** Find the nearest walkable point around (x, z). */
  function findFreeSpot(x, z, r = PLAYER_RADIUS, maxSearch = 60) {
    if (!isBlocked(x, z, r)) return [x, z];
    for (let rad = 1.5; rad <= maxSearch; rad += 1.5) {
      for (let a = 0; a < Math.PI * 2; a += Math.PI / 8) {
        const cx = x + Math.cos(a) * rad;
        const cz = z + Math.sin(a) * rad;
        if (!isBlocked(cx, cz, r)) return [cx, cz];
      }
    }
    return [x, z];
  }

  /** Returns a climbable rooftop ladder if the player is standing right against it. */
  function ladderAt(x, feetY, z) {
    for (let i = 0; i < ladders.length; i++) {
      const l = ladders[i];
      if (feetY < l.minY - 0.8 || feetY > l.maxY + 0.6) continue;
      if (Math.hypot(x - l.x, z - l.z) <= l.radius) return l;
    }
    return null;
  }

  return {
    isBlocked,
    isBlockedAt,
    buildingAt,
    buildingAt3D,
    getRoofHeight,
    getSurfaceHeight,
    ladderAt,
    moveCircle,
    moveCircle3D,
    resolvePosition,
    resolvePosition3D,
    projectileHit,
    findFreeSpot,
  };
}
