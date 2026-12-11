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
  radius: 21, // 광운스퀘어 원형 광장 (Prism Park Central Sunken Plaza)
  blend: 2.5,
  lift: 0.35,
  // 4 sleek concentric granite & timber sunken steps
  rings: [8.0, 11.2, 14.4, 17.6],
  ringStep: 0.3,
};

// Real Kwangwoon Univ. 노천극장 (Outdoor Amphitheater) behind 새빛관 & beside 비마관/화도관,
// cleanly framing the outside of the OSM futsal + basketball courts at [112, -53] with zero court clipping!
export const AMPHITHEATER = {
  x: 112,
  z: -53,
  innerR: 25.5,
  tiers: 6,
  tierDepth: 1.4,
  tierRise: 0.42,
  // Semicircular arc wrapping cleanly along the east/south-east hillside outside both sports courts
  startAng: -Math.PI * 0.44,
  endAng: Math.PI * 0.44,
};

// Grand campus staircases ONLY where real elevation drops require stairs
export const STAIRS = [
  // NW: Real grand staircase between 복지관 and 80주년 기념관 climbing from 광운로 up to 광운스퀘어 (+7.9m)
  { id: 'bokji-library-stairs', a: [-48, -14], b: [-22, 6], width: 9.5, toPlaza: true },
  // 정문 → 복지관 밑 필로티 계단: climbs directly UNDERNEATH 복지관 from flat 정문 up to flat upper campus plaza!
  { id: 'bokji-under-piloti', a: [-62, 43], b: [-45, 35], width: 9.5, toPlaza: true },
  // North: 80주년 기념관 south forecourt up to 광운스퀘어 north rim (+3.2m)
  { id: 'library-to-plaza', a: [-12, -9], b: [-9, 1], width: 8.5, toPlaza: true },
  // East: 광운스퀘어 east rim climbing up to 비마관 plaza (+4.4m)
  { id: 'plaza-to-bima', a: [16, 19], b: [42, 19], width: 9.0, fromPlaza: true },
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
