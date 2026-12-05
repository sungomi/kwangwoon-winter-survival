import * as THREE from 'three';
import { getTerrainHeight } from './terrain.js';
import { PLAZA } from '../data/campusFeatures.js';

/**
 * Builds enterable 1st-floor interiors, furnished rooms/lobbies, rooftop cover,
 * and walkable exterior switchback staircases to rooftops for Kwangwoon campus buildings.
 */

export const LOBBY_HEIGHT = 4.6;
const DOOR_WIDTH = 4.0;
const DOOR_HEIGHT = 3.35;
const WALL_THICK = 0.56;

const IM = {
  floorTile: new THREE.MeshLambertMaterial({ color: '#d7d2c8' }),
  floorDark: new THREE.MeshLambertMaterial({ color: '#b5afa4' }),
  ceiling: new THREE.MeshLambertMaterial({ color: '#e6e8ec', side: THREE.DoubleSide }),
  innerWall: new THREE.MeshLambertMaterial({ color: '#e5e0d5' }),
  doorFrame: new THREE.MeshLambertMaterial({ color: '#27303a' }),
  threshold: new THREE.MeshLambertMaterial({ color: '#8f8c86' }),
  lightPanel: new THREE.MeshBasicMaterial({ color: '#fff8e1' }),
  pillar: new THREE.MeshLambertMaterial({ color: '#d1cbc0' }),
  pillarBase: new THREE.MeshLambertMaterial({ color: '#6b7280' }),
  wood: new THREE.MeshLambertMaterial({ color: '#8a5a36' }),
  woodDark: new THREE.MeshLambertMaterial({ color: '#5c3a21' }),
  deskTop: new THREE.MeshLambertMaterial({ color: '#c49a6c' }),
  bookRed: new THREE.MeshLambertMaterial({ color: '#b91c1c' }),
  bookBlue: new THREE.MeshLambertMaterial({ color: '#1d4ed8' }),
  bookGreen: new THREE.MeshLambertMaterial({ color: '#15803d' }),
  bookAmber: new THREE.MeshLambertMaterial({ color: '#d97706' }),
  metal: new THREE.MeshLambertMaterial({ color: '#475569' }),
  metalLight: new THREE.MeshLambertMaterial({ color: '#94a3b8' }),
  vendingRed: new THREE.MeshLambertMaterial({ color: '#dc2626' }),
  vendingBlue: new THREE.MeshLambertMaterial({ color: '#2563eb' }),
  vendingScreen: new THREE.MeshBasicMaterial({ color: '#bae6fd' }),
  crate: new THREE.MeshLambertMaterial({ color: '#9c6b3f' }),
  hvac: new THREE.MeshLambertMaterial({ color: '#9ca3af' }),
  hvacDark: new THREE.MeshLambertMaterial({ color: '#4b5563' }),
  stairSteel: new THREE.MeshLambertMaterial({ color: '#334155' }),
  stairTread: new THREE.MeshLambertMaterial({ color: '#cbd5e1' }),
  stairRail: new THREE.MeshLambertMaterial({ color: '#1e293b' }),
};

const V = (x, y, z) => new THREE.Vector3(x, y, z);

function pointInPoly(x, z, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i];
    const [xj, zj] = poly[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-9) + xi) inside = !inside;
  }
  return inside;
}

function distToPolyEdges(x, z, poly) {
  let minD = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const l2 = dx * dx + dz * dz;
    if (l2 < 1e-6) continue;
    let t = ((x - a[0]) * dx + (z - a[1]) * dz) / l2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const d = Math.hypot(x - (a[0] + dx * t), z - (a[1] + dz * t));
    if (d < minD) minD = d;
  }
  return minD;
}

function createShape(polygon) {
  const shape = new THREE.Shape();
  polygon.forEach(([x, z], idx) => {
    if (idx === 0) shape.moveTo(x, -z);
    else shape.lineTo(x, -z);
  });
  shape.closePath();
  return shape;
}

function extractEdges(polygon, cx, cz) {
  const edges = [];
  const n = polygon.length;
  for (let i = 0; i < n; i++) {
    const a = polygon[i];
    const b = polygon[(i + 1) % n];
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const len = Math.hypot(dx, dz);
    if (len < 0.4) continue;
    const ux = dx / len;
    const uz = dz / len;
    const mx = (a[0] + b[0]) * 0.5;
    const mz = (a[1] + b[1]) * 0.5;
    // Outward normal: test a point 0.5m along (-uz, ux); if inside polygon, flip
    let nx = -uz;
    let nz = ux;
    if (pointInPoly(mx + nx * 0.5, mz + nz * 0.5, polygon)) {
      nx = -nx;
      nz = -nz;
    } else if (!pointInPoly(mx - nx * 0.5, mz - nz * 0.5, polygon)) {
      // Fallback via centroid
      if ((mx - cx) * nx + (mz - cz) * nz < 0) {
        nx = -nx;
        nz = -nz;
      }
    }
    edges.push({ idx: i, a, b, dx, dz, len, ux, uz, mx, mz, nx, nz, ang: Math.atan2(dz, dx) });
  }
  return edges;
}

/** Decide whether a campus building should have an enterable 1st floor. */
export function isEnterableCampusBuilding(b, bounds) {
  if (!b.isCampus) return false;
  const w = bounds.maxX - bounds.minX;
  const d = bounds.maxZ - bounds.minZ;
  return w >= 11 && d >= 11 && b.height >= 9.5;
}

/**
 * Builds the 1st-floor enterable shell (walls with 2 open doorways, floor, ceiling, lights),
 * interior furniture & cover, rooftop props, and (when height <= 26.5m) a walkable exterior
 * switchback staircase to the rooftop.
 */
export function buildEnterableBuilding({
  b,
  bounds,
  padY,
  roofY,
  wallMat,
  plinthMat,
  batch,
  allBuildings,
  walls,
  covers,
  surfaces,
  ladders,
  interiorLootSpots,
  rooftopLootSpots,
}) {
  const poly = b.polygon;
  const isOpenPiloti = b.name === '복지관';
  const lobbyH = isOpenPiloti ? 6.8 : LOBBY_HEIGHT;
  const floorY = padY + 0.08;
  const ceilingY = padY + lobbyH;
  const edges = extractEdges(poly, bounds.cx, bounds.cz);

  // 1) Pick up to 2 doorway edges (front facing central plaza + a second well-spaced edge)
  const doorCandidates = edges
    .filter((e) => e.len >= 6.8)
    .map((e) => ({
      e,
      plazaScore: Math.hypot(e.mx - PLAZA.x, e.mz - PLAZA.z) - e.len * 0.15,
    }))
    .sort((p, q) => p.plazaScore - q.plazaScore);

  const doorEdgeSet = new Set();
  const doorInfos = [];
  if (!isOpenPiloti && doorCandidates.length > 0) {
    const first = doorCandidates[0].e;
    doorEdgeSet.add(first.idx);
    doorInfos.push(first);
    for (let i = 1; i < doorCandidates.length; i++) {
      const cand = doorCandidates[i].e;
      if (Math.hypot(cand.mx - first.mx, cand.mz - first.mz) >= 11) {
        doorEdgeSet.add(cand.idx);
        doorInfos.push(cand);
        break;
      }
    }
  }

  // 2) Floor & ceiling slabs
  const shape = createShape(poly);
  const floorGeo = new THREE.ShapeGeometry(shape);
  floorGeo.rotateX(-Math.PI / 2);
  batch.add(floorGeo, isOpenPiloti ? IM.floorDark : IM.floorTile, V(0, floorY, 0));

  const ceilGeo = new THREE.ShapeGeometry(shape);
  ceilGeo.rotateX(-Math.PI / 2);
  batch.add(ceilGeo, IM.ceiling, V(0, ceilingY - 0.05, 0));

  // 3) 1st-floor perimeter: either 100% open pass-through piloti (정문 복지관) or walls with open doorways
  const extWallMat = plinthMat || IM.innerWall;
  if (isOpenPiloti) {
    // Open piloti breezeway: NO perimeter blocking walls! Only architectural support columns + smooth approach ramps all around.
    for (const e of edges) {
      const colCount = Math.max(1, Math.floor(e.len / 7.5));
      for (let k = 0; k <= colCount; k++) {
        const t = k / colCount;
        const px = e.a[0] + e.dx * t;
        const pz = e.a[1] + e.dz * t;
        batch.add(new THREE.BoxGeometry(0.85, lobbyH, 0.85), IM.pillar, V(px, padY + lobbyH * 0.5, pz));
        batch.add(new THREE.BoxGeometry(1.05, 0.4, 1.05), IM.pillarBase, V(px, padY + 0.2, pz));
        covers.push({
          x: px,
          z: pz,
          minY: padY,
          topY: ceilingY,
          minX: px - 0.5,
          maxX: px + 0.5,
          minZ: pz - 0.5,
          maxZ: pz + 0.5,
        });
      }
      // Upper perimeter fascia beam so the piloti opening looks clean and architectural
      batch.add(
        new THREE.BoxGeometry(e.len + 0.2, 0.55, WALL_THICK + 0.1),
        extWallMat,
        V(e.mx, ceilingY - 0.28, e.mz),
        -e.ang
      );
      // Smooth walkable ramp connecting outside terrain to the open piloti floor along every long edge
      if (e.len >= 6.0) {
        const outX = e.mx + e.nx * 3.0;
        const outZ = e.mz + e.nz * 3.0;
        const outY = getTerrainHeight(outX, outZ);
        surfaces.push({
          type: 'ramp',
          ax: outX,
          az: outZ,
          bx: e.mx - e.nx * 0.8,
          bz: e.mz - e.nz * 0.8,
          width: Math.max(4.0, e.len - 2.0),
          hA: Math.min(outY, floorY),
          hB: floorY,
        });
      }
    }
  } else {
    for (const e of edges) {
      const hasDoor = doorEdgeSet.has(e.idx);
      const addWallSpan = (t0, t1) => {
        const spanLen = (t1 - t0) * e.len;
        if (spanLen < 0.25) return;
        const sx = e.a[0] + e.dx * t0;
        const sz = e.a[1] + e.dz * t0;
        const ex = e.a[0] + e.dx * t1;
        const ez = e.a[1] + e.dz * t1;
        const mx = (sx + ex) * 0.5;
        const mz = (sz + ez) * 0.5;
        // Outer architectural wall + inner plaster face
        batch.add(
          new THREE.BoxGeometry(spanLen + 0.08, LOBBY_HEIGHT, WALL_THICK),
          extWallMat,
          V(mx, padY + LOBBY_HEIGHT * 0.5, mz),
          -e.ang
        );
        batch.add(
          new THREE.BoxGeometry(spanLen - 0.1, LOBBY_HEIGHT - 0.2, 0.08),
          IM.innerWall,
          V(mx - e.nx * (WALL_THICK * 0.5 + 0.02), padY + LOBBY_HEIGHT * 0.5, mz - e.nz * (WALL_THICK * 0.5 + 0.02)),
          -e.ang
        );
        walls.push({
          a: [sx, sz],
          b: [ex, ez],
          minY: padY - 1.2,
          maxY: ceilingY,
          thick: WALL_THICK + 0.08,
        });
      };

      if (!hasDoor) {
        addWallSpan(0, 1);
      } else {
        const halfFrac = Math.min(0.42, (DOOR_WIDTH * 0.5) / e.len);
        addWallSpan(0, 0.5 - halfFrac);
        addWallSpan(0.5 + halfFrac, 1);

        // Doorway header (transom above 3.35m)
        const headerH = LOBBY_HEIGHT - DOOR_HEIGHT;
        batch.add(
          new THREE.BoxGeometry(DOOR_WIDTH + 0.2, headerH, WALL_THICK + 0.04),
          extWallMat,
          V(e.mx, padY + DOOR_HEIGHT + headerH * 0.5, e.mz),
          -e.ang
        );
        // Dark metal doorframe jambs + lintel + canopy
        for (const s of [-1, 1]) {
          batch.add(
            new THREE.BoxGeometry(0.18, DOOR_HEIGHT, WALL_THICK + 0.14),
            IM.doorFrame,
            V(e.mx + e.ux * s * (DOOR_WIDTH * 0.5), padY + DOOR_HEIGHT * 0.5, e.mz + e.uz * s * (DOOR_WIDTH * 0.5)),
            -e.ang
          );
        }
        batch.add(
          new THREE.BoxGeometry(DOOR_WIDTH + 0.3, 0.18, WALL_THICK + 0.18),
          IM.doorFrame,
          V(e.mx, padY + DOOR_HEIGHT, e.mz),
          -e.ang
        );
        // Welcoming entrance light bar + overhang canopy
        batch.add(
          new THREE.BoxGeometry(DOOR_WIDTH + 1.4, 0.24, 2.2),
          IM.doorFrame,
          V(e.mx + e.nx * 1.15, padY + DOOR_HEIGHT + 0.35, e.mz + e.nz * 1.15),
          -e.ang
        );
        batch.add(
          new THREE.BoxGeometry(DOOR_WIDTH - 0.6, 0.08, 0.25),
          IM.lightPanel,
          V(e.mx + e.nx * 0.6, padY + DOOR_HEIGHT + 0.18, e.mz + e.nz * 0.6),
          -e.ang
        );

        // Walkable entrance threshold & steps connecting outside ground smoothly to floorY
        const outX = e.mx + e.nx * 2.6;
        const outZ = e.mz + e.nz * 2.6;
        const outY = getTerrainHeight(outX, outZ);
        const stepDrop = floorY - outY;
        const apronH = Math.max(0.4, Math.abs(stepDrop)) + 1.4;
        batch.add(
          new THREE.BoxGeometry(DOOR_WIDTH + 0.8, apronH, 2.8),
          IM.threshold,
          V(e.mx + e.nx * 1.35, Math.min(floorY, outY) + Math.abs(stepDrop) * 0.3 - apronH * 0.5 + 0.25, e.mz + e.nz * 1.35),
          -e.ang
        );
        surfaces.push({
          type: 'ramp',
          ax: outX,
          az: outZ,
          bx: e.mx - e.nx * 0.6,
          bz: e.mz - e.nz * 0.6,
          width: DOOR_WIDTH + 0.4,
          hA: Math.min(outY, floorY),
          hB: floorY,
        });
      }
    }
  }

  // 4) Interior columns, ceiling lights, furniture, and indoor loot spots
  const isLibrary = b.name === '80주년 기념관';
  const isUnion = b.name === '복지관';
  const nearDoor = (x, z) => doorInfos.some((d) => Math.hypot(x - d.mx, z - d.mz) < 4.8);

  const stepGrid = 7.5;
  let propIdx = 0;
  for (let gx = bounds.minX + 3.5; gx <= bounds.maxX - 3.5; gx += stepGrid) {
    for (let gz = bounds.minZ + 3.5; gz <= bounds.maxZ - 3.5; gz += stepGrid) {
      if (!pointInPoly(gx, gz, poly) || distToPolyEdges(gx, gz, poly) < 2.2) continue;
      // Keep the under-piloti staircase corridor beneath 복지관 completely open!
      if (isOpenPiloti && gx >= -66 && gx <= -42 && gz >= 28 && gz <= 50) continue;

      // Ceiling light panel at every interior grid point (well-lit rooms!)
      batch.add(new THREE.BoxGeometry(2.2, 0.08, 0.7), IM.lightPanel, V(gx, ceilingY - 0.1, gz));

      if (nearDoor(gx, gz)) {
        // Keep doorway entrance hall open, place a welcome loot spot nearby
        if (propIdx % 2 === 0) interiorLootSpots.push({ x: gx, y: floorY, z: gz });
        propIdx++;
        continue;
      }

      const mode = propIdx % 5;
      if (mode === 0) {
        // Structural concrete/marble column
        batch.add(new THREE.BoxGeometry(0.75, LOBBY_HEIGHT - 0.1, 0.75), IM.pillar, V(gx, floorY + (LOBBY_HEIGHT - 0.1) * 0.5, gz));
        batch.add(new THREE.BoxGeometry(0.95, 0.35, 0.95), IM.pillarBase, V(gx, floorY + 0.175, gz));
        covers.push({
          x: gx,
          z: gz,
          minY: floorY,
          topY: ceilingY,
          minX: gx - 0.48,
          maxX: gx + 0.48,
          minZ: gz - 0.48,
          maxZ: gz + 0.48,
        });
      } else if (mode === 1) {
        if (isLibrary) {
          // Tall double-sided bookshelf with colorful books
          batch.add(new THREE.BoxGeometry(3.2, 2.3, 0.75), IM.woodDark, V(gx, floorY + 1.15, gz));
          const bookMats = [IM.bookRed, IM.bookBlue, IM.bookGreen, IM.bookAmber];
          for (let row = 0; row < 4; row++) {
            batch.add(
              new THREE.BoxGeometry(2.9, 0.32, 0.8),
              bookMats[(propIdx + row) % bookMats.length],
              V(gx, floorY + 0.45 + row * 0.5, gz)
            );
          }
          covers.push({
            x: gx,
            z: gz,
            minY: floorY,
            topY: floorY + 2.3,
            minX: gx - 1.65,
            maxX: gx + 1.65,
            minZ: gz - 0.45,
            maxZ: gz + 0.45,
          });
        } else if (isUnion) {
          // Pair of vending machines
          batch.add(new THREE.BoxGeometry(1.1, 2.1, 0.9), IM.vendingRed, V(gx - 0.65, floorY + 1.05, gz));
          batch.add(new THREE.BoxGeometry(0.85, 0.95, 0.94), IM.vendingScreen, V(gx - 0.65, floorY + 1.35, gz));
          batch.add(new THREE.BoxGeometry(1.1, 2.1, 0.9), IM.vendingBlue, V(gx + 0.65, floorY + 1.05, gz));
          batch.add(new THREE.BoxGeometry(0.85, 0.95, 0.94), IM.vendingScreen, V(gx + 0.65, floorY + 1.35, gz));
          covers.push({
            x: gx,
            z: gz,
            minY: floorY,
            topY: floorY + 2.1,
            minX: gx - 1.25,
            maxX: gx + 1.25,
            minZ: gz - 0.5,
            maxZ: gz + 0.5,
          });
        } else {
          // Academic hall desk cluster + benches
          batch.add(new THREE.BoxGeometry(2.8, 0.14, 1.3), IM.deskTop, V(gx, floorY + 0.82, gz));
          for (const sx of [-1.2, 1.2]) {
            for (const sz of [-0.5, 0.5]) {
              batch.add(new THREE.BoxGeometry(0.1, 0.8, 0.1), IM.metal, V(gx + sx, floorY + 0.4, gz + sz));
            }
          }
          covers.push({
            x: gx,
            z: gz,
            minY: floorY,
            topY: floorY + 0.95,
            minX: gx - 1.45,
            maxX: gx + 1.45,
            minZ: gz - 0.7,
            maxZ: gz + 0.7,
          });
        }
      } else if (mode === 2) {
        // Tactical supply crate stack inside building
        batch.add(new THREE.BoxGeometry(1.4, 1.1, 1.4), IM.crate, V(gx, floorY + 0.55, gz));
        batch.add(new THREE.BoxGeometry(0.95, 0.85, 0.95), IM.wood, V(gx + 0.15, floorY + 1.52, gz - 0.1), 0.35);
        covers.push({
          x: gx,
          z: gz,
          minY: floorY,
          topY: floorY + 1.95,
          minX: gx - 0.78,
          maxX: gx + 0.78,
          minZ: gz - 0.78,
          maxZ: gz + 0.78,
        });
      } else if (mode === 3) {
        // Reception / study counter
        batch.add(new THREE.BoxGeometry(2.6, 1.15, 0.9), IM.wood, V(gx, floorY + 0.575, gz));
        batch.add(new THREE.BoxGeometry(2.75, 0.1, 1.05), IM.floorDark, V(gx, floorY + 1.18, gz));
        covers.push({
          x: gx,
          z: gz,
          minY: floorY,
          topY: floorY + 1.23,
          minX: gx - 1.38,
          maxX: gx + 1.38,
          minZ: gz - 0.52,
          maxZ: gz + 0.52,
        });
      } else {
        // Open floor space -> great indoor loot spawn spot!
        interiorLootSpots.push({ x: gx, y: floorY, z: gz });
      }
      propIdx++;
    }
  }

  // Guarantee at least 1 indoor loot spot per enterable building
  if (pointInPoly(bounds.cx, bounds.cz, poly) && distToPolyEdges(bounds.cx, bounds.cz, poly) > 2.0) {
    interiorLootSpots.push({ x: bounds.cx, y: floorY, z: bounds.cz });
  }

  // 5) Rooftop props (HVAC units, tactical crates) + rooftop loot spots
  let roofPropIdx = 0;
  for (let rx = bounds.minX + 4.5; rx <= bounds.maxX - 4.5; rx += 11) {
    for (let rz = bounds.minZ + 4.5; rz <= bounds.maxZ - 4.5; rz += 11) {
      if (!pointInPoly(rx, rz, poly) || distToPolyEdges(rx, rz, poly) < 3.0) continue;
      if (roofPropIdx % 3 === 0) {
        // Rooftop HVAC unit with consistent winter snow cap
        batch.add(new THREE.BoxGeometry(2.4, 1.45, 1.6), IM.hvac, V(rx, roofY + 0.725, rz));
        batch.add(new THREE.BoxGeometry(2.35, 0.14, 1.55), IM.ceiling, V(rx, roofY + 1.5, rz));
        covers.push({
          x: rx,
          z: rz,
          minY: roofY,
          topY: roofY + 1.55,
          minX: rx - 1.25,
          maxX: rx + 1.25,
          minZ: rz - 0.85,
          maxZ: rz + 0.85,
          isRooftop: true,
        });
      } else if (roofPropIdx % 3 === 1) {
        rooftopLootSpots.push({ x: rx, y: roofY, z: rz });
      }
      roofPropIdx++;
    }
  }

  // 6) Sleek vertical steel roof-access ladder (replaces bulky exterior staircases!)
  if (b.height <= 36.5) {
    const ladderEdge = edges
      .filter((e) => e.len >= 6.5 && !doorEdgeSet.has(e.idx))
      .concat(edges.filter((e) => e.len >= 6.5))
      .find((e) => {
        const tx = e.mx + e.nx * 1.4;
        const tz = e.mz + e.nz * 1.4;
        for (const other of allBuildings) {
          if (other === b || !other.polygon) continue;
          if (pointInPoly(tx, tz, other.polygon)) return false;
        }
        return true;
      });

    if (ladderEdge) {
      buildRooftopLadder(ladderEdge, padY, roofY, batch, ladders);
    }
  }

  return { floorY, ceilingY, doorEdges: doorInfos };
}

/**
 * Builds a sleek vertical steel roof-access ladder flush against an exterior wall,
 * with safety cage hoops above 4m and a climbable ladder trigger volume.
 */
function buildRooftopLadder(e, padY, roofY, batch, ladders) {
  const LADDER_W = 0.72;
  const WALL_OFF = 0.44;
  const lx = e.mx + e.nx * WALL_OFF;
  const lz = e.mz + e.nz * WALL_OFF;
  const baseGround = Math.min(padY, getTerrainHeight(lx + e.nx * 0.5, lz + e.nz * 0.5));
  const minY = baseGround;
  const topRailY = roofY + 1.15; // extends above roof parapet for clean climb-over
  const totalH = topRailY - minY;

  // Two vertical steel side rails
  for (const s of [-1, 1]) {
    const rx = lx + e.ux * s * (LADDER_W * 0.5);
    const rz = lz + e.uz * s * (LADDER_W * 0.5);
    batch.add(new THREE.BoxGeometry(0.06, totalH, 0.06), IM.stairRail, V(rx, minY + totalH * 0.5, rz), -e.ang);
  }

  // Horizontal steel rungs every 0.34m
  const rungCount = Math.max(6, Math.floor((roofY + 0.35 - minY) / 0.34));
  for (let i = 1; i <= rungCount; i++) {
    const ry = minY + i * 0.34;
    batch.add(new THREE.BoxGeometry(LADDER_W, 0.045, 0.045), IM.metalLight, V(lx, ry, lz), -e.ang);
  }

  // Wall-mount standoff brackets every 2.4m
  for (let by = minY + 1.4; by < roofY - 0.5; by += 2.4) {
    for (const s of [-1, 1]) {
      const bx = e.mx + e.ux * s * (LADDER_W * 0.5) + e.nx * (WALL_OFF * 0.5);
      const bz = e.mz + e.uz * s * (LADDER_W * 0.5) + e.nz * (WALL_OFF * 0.5);
      batch.add(new THREE.BoxGeometry(0.05, 0.06, WALL_OFF), IM.stairSteel, V(bx, by, bz), -e.ang);
    }
  }

  // Safety cage hoops above 4.2m on tall ladders
  if (totalH > 8) {
    for (let cy = minY + 4.2; cy < roofY - 0.8; cy += 2.2) {
      const cx = lx + e.nx * 0.42;
      const cz = lz + e.nz * 0.42;
      batch.add(new THREE.BoxGeometry(LADDER_W + 0.24, 0.05, 0.05), IM.stairSteel, V(cx + e.nx * 0.28, cy, cz + e.nz * 0.28), -e.ang);
      for (const s of [-1, 1]) {
        batch.add(
          new THREE.BoxGeometry(0.05, 0.05, 0.65),
          IM.stairSteel,
          V(lx + e.ux * s * (LADDER_W * 0.5 + 0.1) + e.nx * 0.35, cy, lz + e.uz * s * (LADDER_W * 0.5 + 0.1) + e.nz * 0.35),
          -e.ang
        );
      }
    }
  }

  if (ladders) {
    ladders.push({
      x: lx + e.nx * 0.45,
      z: lz + e.nz * 0.45,
      nx: e.nx,
      nz: e.nz,
      minY,
      maxY: roofY,
      radius: 1.2,
    });
  }
}
