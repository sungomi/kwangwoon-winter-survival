/**
 * Hand-placed campus landscape features (local meters, x = east, z = south), traced from the
 * Kakao Map skyview over the OSM building outlines.
 *
 *  - The central round plaza (원형 광장) sits ~4m above 광운로; its concentric rings are steps
 *    down into a shallow sunken circle.
 *  - A wide staircase climbs from 광운로 to the plaza on its north-west side.
 *  - Terraced flower beds step down south of the plaza toward 옥의관.
 *  - 80주년기념관 (중앙도서관) faces the plaza with its entrance, has a solar-panel roof and a lawn
 *    garden with crossing paths on its east side.
 *  - 정문 / 후문 and building entrances come from OSM entrance nodes.
 */

export const PLAZA = {
  x: -5,
  z: 22,
  radius: 21, // outer paved promenade around 노천극장 (Kwangwoon Square Amphitheater)
  blend: 2.5, // edge transition; where natural ground is far lower this becomes a retaining wall
  lift: 0.35, // above natural ground at the rim
  // 7 stepped amphitheater seating tiers descending into the central sunken stage (r = 7.5m)
  rings: [7.5, 9.1, 10.7, 12.3, 13.9, 15.5, 17.1],
  ringStep: 0.36,
};

// Grand campus staircases aligned with real Kwangwoon campus corridors
export const STAIRS = [
  // NW: Real grand staircase between 복지관 and 80주년 기념관 climbing from 광운로 up to 광운스퀘어/노천극장!
  { id: 'bokji-library-stairs', a: [-48, -14], b: [-22, 6], width: 9.5, toPlaza: true },
  // West: straight from 정문 / 복지관 open piloti breezeway up to 노천극장/광운스퀘어 west rim
  { id: 'bokji-to-plaza', a: [-39, 28], b: [-26, 24], width: 9.0, toPlaza: true },
  // North: 80주년 기념관 south forecourt up to 노천극장/광운스퀘어 north rim
  { id: 'library-to-plaza', a: [-12, -9], b: [-9, 1], width: 8.5, toPlaza: true },
  // East: 광운스퀘어 east rim climbing up to 비마관 plaza
  { id: 'plaza-to-bima', a: [16, 19], b: [42, 19], width: 9.0, fromPlaza: true },
  // South: 광운스퀘어 south rim down toward 옥의관 / 다산재 corridor
  { id: 'plaza-south', a: [-3, 43], b: [-1, 52], width: 8.5, fromPlaza: true },
];

// Raised planter terraces (cover + walls), stepping down to the south-east of the plaza
export const TERRACES = [
  { x: 14, z: 42, w: 16, d: 5, h: 0.9, rot: -0.35 },
  { x: 18, z: 49, w: 15, d: 5, h: 0.75, rot: -0.35 },
  { x: 22, z: 56, w: 13, d: 5, h: 0.6, rot: -0.35 },
];

// 80주년기념관 east lawn garden with two crossing paths
export const LIBRARY_LAWN = {
  polygon: [
    [8, -66],
    [52, -60],
    [56, -22],
    [12, -26],
  ],
  paths: [
    [[8, -66], [56, -22]],
    [[52, -60], [12, -26]],
  ],
};

export const LIBRARY = {
  name: '80주년 기념관',
  sign: '중앙도서관 · CENTRAL LIBRARY',
  entranceFacing: 'plaza',
};

// Real gates from OSM (entrance=gate), cleared of adjacent building corners
export const GATES = [
  { id: 'main', label: '광운대학교', sub: 'KWANGWOON UNIVERSITY · 정문', x: -76, z: 58, width: 10.5 },
  { id: 'back', label: '광운대학교 후문', sub: 'BACK GATE', x: 188, z: -61, width: 9 },
];

// OSM entrance=yes nodes (building doors)
export const ENTRANCES = [
  [-163, -11],
  [54, 19],
  [42, -73],
  [-110, 18],
  [-157, -61],
  [-156, -124],
];
