// Scroll-scene pictures of the "night-mission" design (a night drive through a neon city — a birthday, a
// bar or a bat mitzvah): five full-screen 9:16 pictures of one drive, all seen from the same road — one
// camera, one horizon (44% down), one vanishing point in the middle — so they cross-fade as one ride: the
// boulevard, a tunnel of light rings, a cable-stayed bridge over the bay, the seafront with its big wheel,
// and the street of the party. Everything is invented here: no real city, sign, brand or lettering.
// The app draws the car on the road and, at the end, the gate it drives through — so the middle lane is
// always clear, and there is no other car near the camera.
//
//   node scripts/scene-art/night-mission.mjs [scene …]            the files, and their entries in the list
//   node scripts/scene-art/night-mission.mjs --draft <dir> [scene …]  drafts only
import { W, H, paintScenes, prng, mix, r1, r3, nid, pts, glow, vignette, svgLayer } from './kit.mjs';
import {
  camera,
  worldPath,
  floorLine,
  stars,
  bokeh,
  bokehField,
  beam,
  hazeTex,
  blurred,
  vgrad,
  rgrad,
} from './action-shared.mjs';

/** the design's palette */
const C = {
  night: '#0B0820',
  shade: '#080617',
  violet: '#2A1A5E',
  plum: '#5B2474',
  pink: '#FF3D81',
  coral: '#FF7A59',
  amber: '#FFB51F',
  cyan: '#29E0F0',
  lime: '#B8F545',
  blue: '#4C6BFF',
  white: '#FFF4EA',
};
const NEON = [C.pink, C.cyan, C.amber, C.lime, C.blue, C.coral];

/** the horizon, and the one camera of the whole ride: 3.2 m over the middle of the road */
const HZ = 845;
const cam = camera({ h: 3.2, f: 900, cy: HZ });
const ROAD = 6.4;
const Z0 = 2.4;

const quad = (a, b, c, d) =>
  `M${[a, b, c, d]
    .map((p) =>
      cam
        .at(...p)
        .map(r1)
        .join(' '),
    )
    .join('L')}Z`;
const clipBelow = (inner) => {
  const id = nid('cb');
  return `<defs><clipPath id="${id}"><rect x="0" y="${HZ}" width="${W}" height="${H - HZ}"/></clipPath></defs><g clip-path="url(#${id})">${inner}</g>`;
};

/** a neon tube: a wide halo, the color, a white-hot core */
const tube = (d, color, w = 5, a = 1) =>
  `<g fill="none" stroke-linecap="round" stroke-linejoin="round" opacity="${a}">${blurred(w * 3, `<path d="${d}" stroke="${color}" stroke-width="${r1(w * 4)}" opacity=".55"/>`)}${blurred(w * 0.8, `<path d="${d}" stroke="${color}" stroke-width="${r1(w * 1.8)}"/>`)}<path d="${d}" stroke="${mix(color, '#ffffff', 0.72)}" stroke-width="${r1(w * 0.6)}"/></g>`;

// ---------------------------------------------------------------------------------------------------
// the sky, the road

const sky = (stops) => vgrad(stops, [0, 0, W, HZ + 4]);

const road = ({ tint = C.plum, edge = C.pink, lines = '#ffe9c9', wall = false } = {}) => {
  let s = vgrad(
    [
      [0, mix(tint, '#1a1236', 0.45)],
      [0.16, '#1b1438'],
      [0.55, '#120d28'],
      [1, '#0b0819'],
    ],
    [0, HZ, W, H - HZ],
  );
  // the carriageway, darker than the pavements
  if (!wall)
    s += `<path d="${quad([-ROAD, Z0], [-ROAD, 400], [ROAD, 400], [ROAD, Z0])}" fill="#0d0a1e" opacity=".72"/>`;
  return {
    under: s,
    over:
      hazeTex({
        box: [0, HZ, W, H - HZ],
        color: '#cdb8ff',
        a: 0.13,
        freq: [0.02, 0.12],
        oct: 3,
        seed: 4,
        k: 2,
        b: -0.9,
      }) +
      // the lane marks: two dashed lines, the middle lane between them
      [-2.1, 2.1]
        .map((x) => {
          let d = '';
          for (let z = 3; z < 160; z += 7)
            d += quad([x - 0.07, z], [x - 0.07, z + 3.2], [x + 0.07, z + 3.2], [x + 0.07, z]);
          return `<path d="${d}" fill="${lines}" opacity=".62"/>`;
        })
        .join('') +
      // the kerbs: a thin line of light along each side
      [-ROAD, ROAD]
        .map((x) => tube(worldPath(cam, floorLine([x, 5, 0.12], [x, 300, 0.12], 60)), edge, 2.4, 0.8))
        .join(''),
  };
};

/** lines of light left by the traffic far ahead: white toward us on the left, red away on the right */
const trails = (a = 1) => {
  const t = (x, y, z0, z1, c, w) => {
    const d = worldPath(cam, floorLine([x, z0, y], [x, z1, y], 50));
    return `<g opacity="${r3(a)}">${blurred(5, `<path d="${d}" stroke="${c}" stroke-width="${w * 3}" opacity=".5"/>`)}<path d="${d}" stroke="${mix(c, '#ffffff', 0.4)}" stroke-width="${w}"/></g>`;
  };
  return `<g fill="none" stroke-linecap="round" style="mix-blend-mode:screen">${t(-4.6, 0.7, 22, 260, '#ffe3b0', 2)}${t(-3.6, 0.7, 30, 260, '#ffe3b0', 1.6)}${t(3.6, 0.8, 34, 260, '#ff3b4e', 1.8)}${t(4.6, 0.8, 26, 260, '#ff3b4e', 2.2)}</g>`;
};

// ---------------------------------------------------------------------------------------------------
// the street: buildings on both sides, drawn from the far end to us; with k = −1 the same street upside
// down under the road — its reflection in the wet asphalt

const lit = (rnd, warm) => {
  const u = rnd();
  if (u < warm) return ['#ffd9a0', '#ffc070', '#ffe9cc'][Math.floor(rnd() * 3)];
  if (u < warm + 0.1) return [C.cyan, C.pink, '#b79cff'][Math.floor(rnd() * 3)];
  return null;
};

/** one building: x0 the face along the road, z0…z1 its length, h its height, `side` −1 left / 1 right */
const building = ({ side, x0, w, z0, z1, h, seed, tone, k, warm = 0.34, top }) => {
  const rnd = prng(seed * 977 + 31);
  const X0 = side * x0;
  const X1 = side * (x0 + w);
  const haze = Math.min(0.75, z0 / 170);
  const wallC = mix(tone, C.plum, haze);
  let s = '';
  // the end wall facing us, then the long face along the road (a little lighter: it catches the signs)
  s += `<path d="${quad([X0, z0, 0], [X0, z0, k * h], [X1, z0, k * h], [X1, z0, 0])}" fill="${mix(wallC, '#05030f', 0.35)}"/>`;
  s += `<path d="${quad([X0, z0, 0], [X0, z0, k * h], [X0, z1, k * h], [X0, z1, 0])}" fill="${wallC}"/>`;
  const byC = new Map();
  const add = (c, d) => byC.set(c, (byC.get(c) ?? '') + d);
  const floor = 3.3;
  for (let y = 4.6; y < h - 1.6; y += floor) {
    for (let z = z0 + 0.9; z < z1 - 1.5; z += 2.5) {
      const c = lit(rnd, warm);
      const d = quad(
        [X0, z, k * y],
        [X0, z, k * (y + 1.7)],
        [X0, z + 1.5, k * (y + 1.7)],
        [X0, z + 1.5, k * y],
      );
      add(c ?? mix(wallC, '#8f86d8', 0.16), d);
    }
    for (let x = x0 + 0.8; x < x0 + w - 1.4; x += 2.4) {
      const c = lit(rnd, warm * 0.8);
      const d = quad(
        [side * x, z0, k * y],
        [side * x, z0, k * (y + 1.7)],
        [side * (x + 1.4), z0, k * (y + 1.7)],
        [side * (x + 1.4), z0, k * y],
      );
      add(c ?? mix(wallC, '#6a62b0', 0.1), d);
    }
  }
  for (const [c, d] of byC) s += `<path d="${d}" fill="${c}" opacity="${r3(0.82 - haze * 0.5)}"/>`;
  // the shop windows at the street's level, and a line of light on the roof
  const shop = NEON[Math.floor(rnd() * NEON.length)];
  s += `<path d="${quad([X0, z0 + 0.5, k * 0.5], [X0, z0 + 0.5, k * 3.1], [X0, z1 - 0.5, k * 3.1], [X0, z1 - 0.5, k * 0.5])}" fill="${mix(shop, '#ffe2b8', 0.45)}" opacity="${r3(0.8 - haze * 0.4)}"/>`;
  let bars = '';
  for (let z = z0 + 0.5; z < z1 - 0.6; z += 2.1)
    bars += quad([X0, z, k * 0.4], [X0, z, k * 3.2], [X0, z + 0.28, k * 3.2], [X0, z + 0.28, k * 0.4]);
  bars += quad([X0, z0, k * 2.5], [X0, z0, k * 2.62], [X0, z1, k * 2.62], [X0, z1, k * 2.5]);
  s += `<path d="${bars}" fill="#160e30" opacity=".8"/>`;
  s += blurred(
    16,
    `<path d="${quad([X0, z0, 0], [X0, z0, k * 5], [X0, z1, k * 5], [X0, z1, 0])}" fill="${shop}" opacity=".45"/>`,
  );
  if (top && z0 > 5) {
    const c = NEON[Math.floor(rnd() * 3)];
    s += tube(
      `${pts([cam.at(X1, z0, k * h), cam.at(X0, z0, k * h), cam.at(X0, z1, k * h)])}`,
      c,
      Math.max(1.2, 40 / z0),
      0.9,
    );
  }
  return s;
};

/** a sign hung out over the pavement: a panel facing us, framed in neon, with a drawn emblem (never letters) */
const EMBLEMS = {
  note: 'M-.16 .3V-.32L.26 -.42V.18M-.16 .3a.13 .1 0 1 1 -.02 -.08M.26 .18a.13 .1 0 1 1 -.02 -.08',
  bolt: 'M.1 -.45L-.24 .06H.02L-.1 .45L.26 -.1H0Z',
  palm: 'M.02 .45C.02 .15 .06 0 0 -.14M0 -.14C-.14 -.3 -.3 -.26 -.38 -.1M0 -.14C-.1 -.36 -.26 -.42 -.36 -.36M0 -.14C.14 -.3 .3 -.26 .38 -.1M0 -.14C.1 -.36 .26 -.42 .36 -.36',
  disc: 'M-.36 0a.36 .36 0 1 0 .72 0a.36 .36 0 1 0 -.72 0M-.12 0a.12 .12 0 1 0 .24 0a.12 .12 0 1 0 -.24 0',
  cup: 'M-.34 -.34H.34L0 .06ZM0 .06V.4M-.2 .4H.2',
  waves:
    'M-.36 -.2q.12 -.16 .24 0t.24 0t.24 0M-.36 .04q.12 -.16 .24 0t.24 0t.24 0M-.36 .28q.12 -.16 .24 0t.24 0t.24 0',
  arrow: 'M-.3 -.36L.02 0L-.3 .36M.02 -.36L.34 0L.02 .36',
};
const sign = ({ side, x, z, y, w, h, color, emblem, k }) => {
  const [ax, ay] = cam.at(side * x, z, k * (y + h));
  const [bx, by] = cam.at(side * (x + w), z, k * y);
  const [l, r, t, b] = [Math.min(ax, bx), Math.max(ax, bx), Math.min(ay, by), Math.max(ay, by)];
  const u = Math.min(r - l, b - t);
  const e = EMBLEMS[emblem]; // unit art, scaled below
  const sw = Math.max(1.4, u * 0.05);
  return (
    glow({
      x: (l + r) / 2,
      y: (t + b) / 2,
      rx: (r - l) * 2.1,
      ry: (b - t) * 1.4,
      color,
      a: 0.5,
      blend: 'screen',
    }) +
    `<rect x="${r1(l)}" y="${r1(t)}" width="${r1(r - l)}" height="${r1(b - t)}" rx="${r1(u * 0.12)}" fill="#0c0822" opacity=".9"/>` +
    tube(`M${r1(l + sw)} ${r1(t + sw)}H${r1(r - sw)}V${r1(b - sw)}H${r1(l + sw)}Z`, color, sw * 0.8) +
    `<g transform="translate(${r1((l + r) / 2)} ${r1((t + b) / 2)}) scale(${r1(u * 0.86)} ${r1(u * 0.86 * k)})" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="${e}" stroke="${color}" stroke-width=".13" opacity=".45"/><path d="${e}" stroke="${mix(color, '#ffffff', 0.65)}" stroke-width=".055"/></g>`
  );
};

/** a street lamp: a thin mast, its arm over the road, the light and its halo */
const lamp = ({ side, z, k, color = '#ffd08a', x = 7.4, h = 8 }) => {
  const sw = Math.max(1, 110 / z);
  const d = pts([
    cam.at(side * x, z, 0),
    cam.at(side * x, z, k * h),
    cam.at(side * (x - 2.2), z, k * (h + 0.5)),
  ]);
  const [lx, ly] = cam.at(side * (x - 2.2), z, k * (h + 0.4));
  return `<path d="${d}" fill="none" stroke="#1a1233" stroke-width="${r1(sw)}"/>${glow({ x: lx, y: ly, rx: 1500 / z, color, a: 0.75, blend: 'screen' })}<ellipse cx="${r1(lx)}" cy="${r1(ly)}" rx="${r1(260 / z)}" ry="${r1(80 / z)}" fill="#fff3dc"/>`;
};

/** a palm: a leaning trunk with a spiral of small lights, and arched fronds in the dark, rim-lit */
const palm = ({ side, z, x = 8.6, h = 9, k, seed = 1, light = C.amber, rim = C.pink }) => {
  const rnd = prng(seed * 733 + 5);
  const u = 900 / z;
  const lean = (rnd() - 0.5) * 1.2;
  const at = (t) => cam.at(side * x + lean * t * t, z, k * h * t);
  let s = `<path d="${pts(Array.from({ length: 13 }, (_, i) => at(i / 12)))}" fill="none" stroke="#150d2c" stroke-width="${r1(u * 0.34)}" stroke-linecap="round"/>`;
  let dots = '';
  for (let i = 0; i < 46; i++) {
    const [px, py] = at(0.04 + (i / 46) * 0.88);
    dots += `<circle cx="${r1(px + Math.sin(i * 1.3) * u * 0.17)}" cy="${r1(py)}" r="${r1(Math.max(0.8, u * 0.035))}"/>`;
  }
  s += `<g fill="${light}">${blurred(u * 0.06, dots)}${dots}</g>`;
  const [cx, cy] = at(1);
  let fr = '';
  let edge = '';
  for (let i = 0; i < 13; i++) {
    const a = -Math.PI * (0.02 + (0.96 * i) / 12) + (rnd() - 0.5) * 0.16;
    const L = u * (2.1 + rnd() * 1.3);
    const tip = [cx + Math.cos(a) * L, cy + k * (Math.sin(a) * L * 0.55 + L * 0.42)];
    const mid = [cx + Math.cos(a) * L * 0.55, cy + k * (Math.sin(a) * L * 0.75 - L * 0.08)];
    const q = (t) => {
      const v = 1 - t;
      return [0, 1].map((c) => v * v * [cx, cy][c] + 2 * v * t * mid[c] + t * t * tip[c]);
    };
    edge += pts(Array.from({ length: 12 }, (_, j) => q(j / 11)));
    for (let j = 2; j < 22; j++) {
      const t = j / 22;
      const [px, py] = q(t);
      const l = u * (0.55 + rnd() * 0.5) * Math.sin(Math.PI * Math.min(1, t * 0.9 + 0.12));
      fr += `M${r1(px)} ${r1(py)}l${r1(Math.cos(a) * l * 0.5 - l * 0.12)} ${r1(k * l * 0.8)}M${r1(px)} ${r1(py)}l${r1(Math.cos(a) * l * 0.5 + l * 0.2)} ${r1(k * l * 0.62)}`;
    }
  }
  return `${s}<g fill="none" stroke-linecap="round"><path d="${fr}" stroke="#160e30" stroke-width="${r1(Math.max(1, u * 0.09))}"/><path d="${edge}" stroke="${rim}" stroke-width="${r1(Math.max(0.8, u * 0.035))}" opacity=".6"/></g>`;
};

const byDepth = (items, k) =>
  items
    .sort((a, b) => b.z - a.z)
    .map((it) => it.draw(k))
    .join('');

/** the things on the street and their reflection, stretched and blurred, in the wet road */
const withReflection = (items, { a = 0.5, blur = '5 16' } = {}) => {
  const f = nid('rf');
  return {
    mirror: `<defs><filter id="${f}" x="0" y="${HZ}" width="${W}" height="${H - HZ}" filterUnits="userSpaceOnUse"><feGaussianBlur stdDeviation="${blur}"/></filter></defs>${clipBelow(`<g filter="url(#${f})" opacity="${a}">${byDepth([...items], -1)}</g>`)}`,
    solid: byDepth([...items], 1),
  };
};

/** both rows of buildings, from z0 to z1 */
const rows = ({ sides = [-1, 1], z0 = 5, z1 = 190, seed = 1, h = [14, 34], x0 = 9.4, warm }) => {
  const out = [];
  for (const side of sides) {
    const rnd = prng(seed * 1709 + (side + 2) * 101);
    let z = z0 + (side > 0 ? 0 : -1.5);
    let i = 0;
    while (z < z1) {
      const len = 9 + rnd() * 8;
      const b = {
        side,
        x0: x0 + rnd() * 1.4,
        w: 10 + rnd() * 8,
        z0: z,
        z1: z + len,
        h: h[0] + (h[1] - h[0]) * rnd() ** 1.4,
        seed: seed * 50 + i * 2 + (side > 0 ? 1 : 0),
        tone: ['#1c1442', '#251650', '#16173f', '#2d1748'][Math.floor(rnd() * 4)],
        warm,
        top: rnd() < 0.55,
      };
      out.push({ z: z + 0.01, draw: (k) => building({ ...b, k }) });
      z += len + 0.8 + rnd() * 1.5;
      i++;
    }
  }
  return out;
};

/** a far skyline along the horizon: flat towers in the haze with small lights */
const skyline = ({
  seed = 1,
  h = [40, 210],
  n = 34,
  color = '#3a2166',
  x0 = -20,
  x1 = W + 20,
  base = HZ + 2,
  a = 1,
  up = true,
}) => {
  const rnd = prng(seed * 409 + 17);
  const dir = up ? 1 : -1;
  let t = '';
  let l = '';
  for (let i = 0; i < n; i++) {
    const w = 26 + rnd() * 46;
    const x = x0 + rnd() * (x1 - x0);
    const hh = h[0] + (h[1] - h[0]) * rnd() ** 2;
    t += `<rect x="${r1(x)}" y="${r1(up ? base - hh : base)}" width="${r1(w)}" height="${r1(hh)}"/>`;
    for (let j = 0; j < hh / 7; j++)
      if (rnd() < 0.75)
        l += `<rect x="${r1(x + 4 + rnd() * (w - 9))}" y="${r1(base - dir * (6 + rnd() * (hh - 10)))}" width="3" height="4" fill="${rnd() < 0.7 ? '#ffd9a0' : NEON[Math.floor(rnd() * 3)]}" opacity="${r3(0.35 + rnd() * 0.6)}"/>`;
  }
  return `<g opacity="${a}">${blurred(1.2, `<g fill="${color}">${t}</g>`)}${l}</g>`;
};

const haze = (color, a = 0.6, ry = 260) =>
  glow({ x: W / 2, y: HZ, rx: 900, ry, color, a, blend: 'screen' }) +
  glow({
    x: W / 2,
    y: HZ,
    rx: 300,
    ry: ry * 0.5,
    color: mix(color, '#ffffff', 0.4),
    a: a * 0.7,
    blend: 'screen',
  });

const moonDisc = (x, y, r) =>
  glow({ x, y, rx: r * 5, color: '#c9b6ff', a: 0.4, blend: 'screen' }) +
  rgrad({
    x,
    y,
    rx: r,
    stops: [
      [0, '#fff6ea'],
      [0.8, '#f3dfe6'],
      [1, '#d9b9da'],
    ],
  }) +
  blurred(
    5,
    `<g fill="#c3a4cd" opacity=".45"><ellipse cx="${x - r * 0.3}" cy="${y - r * 0.2}" rx="${r * 0.24}" ry="${r * 0.17}"/><ellipse cx="${x + r * 0.28}" cy="${y + r * 0.24}" rx="${r * 0.3}" ry="${r * 0.2}"/></g>`,
  );

// ---------------------------------------------------------------------------------------------------
// the pictures

/** the boulevard: two rows of towers, hung signs, lamps, the wet road between them */
const boulevard = () => {
  const street = [
    ...rows({ seed: 7, h: [15, 38] }),
    ...[
      [-1, 9.5, 8.4, 5.6, C.cyan, 'note'],
      [1, 12, 7.2, 5.2, C.pink, 'palm'],
      [-1, 19, 10.5, 6.4, C.amber, 'disc'],
      [1, 24, 11.5, 7, C.lime, 'bolt'],
      [-1, 34, 13, 7, C.pink, 'cup'],
      [1, 42, 14, 8, C.cyan, 'waves'],
      [-1, 56, 15, 8, C.blue, 'arrow'],
      [1, 70, 15, 9, C.amber, 'note'],
    ].map(([side, z, y, h, color, emblem]) => ({
      z,
      draw: (k) => sign({ side, x: 6.9, z, y, w: 2.7 + z * 0.012, h, color, emblem, k }),
    })),
    ...[14, 28, 44, 64, 92].flatMap((z) => [-1, 1].map((side) => ({ z, draw: (k) => lamp({ side, z, k }) }))),
  ];
  const { mirror, solid } = withReflection(street, { a: 0.55 });
  const r = road();
  return [
    svgLayer(
      sky([
        [0, '#0d0a2a'],
        [0.45, '#2a1660'],
        [0.8, '#6d2a7e'],
        [1, '#d8487e'],
      ]) +
        stars({ n: 120, box: [0, 0, W, 480], seed: 3, a: [0.2, 0.7], size: [0.5, 1.3], bright: 0.02 }) +
        skyline({ seed: 5, x0: 340, x1: 740, n: 18, h: [40, 150], color: '#5a2670' }) +
        haze(C.coral, 0.75) +
        r.under +
        mirror +
        solid +
        r.over +
        trails() +
        haze(C.pink, 0.3, 160) +
        vignette(0.4, C.shade, 0.5),
    ),
  ];
};

/** the tunnel: rings of light one after another round the road, panelled walls between them */
const tunnel = () => {
  const arch = (z, k = 1, r = 0) => {
    const [hw, h] = [8.2 - r, 7.4 - r];
    const p = [
      [-hw, z, 0],
      [-hw, z, k * (h - 3.4)],
    ];
    for (let i = 0; i <= 16; i++) {
      const a = Math.PI - (Math.PI * i) / 16;
      p.push([hw * Math.cos(a), z, k * (h - 3.4 + 3.4 * Math.sin(a))]);
    }
    p.push([hw, z, 0]);
    return pts(p.map((q) => cam.at(...q)));
  };
  const zs = [3.4, 5, 7.2, 10, 14, 19.5, 27, 37, 51, 70, 96];
  const colors = [C.pink, C.cyan, C.pink, C.amber, C.pink, C.cyan, C.pink, C.amber, C.pink, C.cyan, C.pink];
  let walls = '';
  for (let i = zs.length - 1; i >= 0; i--)
    walls += `<path d="${arch(zs[i])}Z" fill="none" stroke="${mix('#1a1140', colors[i], 0.1)}" stroke-width="${r1(520 / zs[i])}" opacity=".9"/>`;
  // the walls' panels: long lines to the vanishing point
  let lines = '';
  for (const y of [0.9, 1.9, 2.9, 4])
    for (const side of [-1, 1])
      lines += worldPath(cam, floorLine([side * 8.2, 2.6, y], [side * 8.2, 200, y], 50));
  for (const x of [-5.6, -2.8, 0, 2.8, 5.6]) {
    const y = 4 + 3.4 * Math.sqrt(1 - (x / 8.2) ** 2);
    lines += worldPath(cam, floorLine([x, 4.5, y], [x, 200, y], 50));
  }
  const rings = (k) =>
    zs
      .map((z, i) => tube(arch(z, k, 0.15), colors[i], Math.min(13, 52 / z + 0.8), k > 0 ? 1 : 0.8))
      .reverse()
      .join('');
  const f = nid('tr');
  const r = road({ tint: '#3a1b66', edge: C.cyan, wall: true });
  return [
    svgLayer(
      `<rect width="${W}" height="${H}" fill="#110b2c"/>` +
        rgrad({
          x: W / 2,
          y: HZ - 40,
          rx: 900,
          ry: 1000,
          stops: [
            [0, '#5d2a86'],
            [0.35, '#2f1a5e'],
            [1, '#110b2c', 0],
          ],
        }) +
        walls +
        `<path d="${lines}" fill="none" stroke="#b79cff" stroke-width="1.6" opacity=".22"/>` +
        r.under +
        `<defs><filter id="${f}" x="0" y="${HZ}" width="${W}" height="${H - HZ}" filterUnits="userSpaceOnUse"><feGaussianBlur stdDeviation="7 15"/></filter></defs>` +
        clipBelow(`<g filter="url(#${f})" opacity=".6">${rings(-1)}</g>`) +
        rings(1) +
        r.over +
        trails(0.8) +
        haze('#ff9fc0', 0.85, 150) +
        vignette(0.45, C.shade, 0.5),
    ),
  ];
};

/** the bridge: two tall masts and their fans of cables, the bay on both sides, the city's lights across it */
const bridge = () => {
  const mast = (z, k) => {
    const legs = [-1, 1].map((s) =>
      pts([
        cam.at(s * 7.6, z, 0),
        cam.at(s * 6.4, z, k * 9),
        cam.at(s * 1.1, z, k * 30),
        cam.at(0, z, k * 33),
      ]),
    );
    const u = 900 / z;
    return (
      `<g fill="none" stroke-linejoin="round"><path d="${legs.join('')}" stroke="#1a1140" stroke-width="${r1(u * 0.95)}"/><path d="${legs.join('')}" stroke="#7a56c8" stroke-width="${r1(u * 0.5)}" opacity=".75"/></g>` +
      tube(legs.join(''), C.cyan, Math.max(1.6, u * 0.07), 0.95)
    );
  };
  const cables = (z, k) => {
    let d = '';
    for (const s of [-1, 1])
      for (let i = 1; i <= 13; i++)
        for (const dir of [-1, 1]) {
          const zz = z + dir * i * (z > 50 ? 3.4 : 2.05);
          if (zz < 3) continue;
          d += pts([cam.at(s * 0.7, z, k * (17 + i * 1.1)), cam.at(s * 7, zz, k * 0.7)]);
        }
    return `<path d="${d}" fill="none" stroke="#d9c8ff" stroke-width="${z > 50 ? 1.1 : 1.8}" opacity=".62"/>`;
  };
  const items = [30, 88].map((z) => ({ z, draw: (k) => cables(z, k) + mast(z, k) }));
  for (const z of [8, 13, 20, 38, 52, 72])
    for (const side of [-1, 1])
      items.push({ z, draw: (k) => lamp({ side, z, k, h: 5, x: 7.2, color: '#ffc78f' }) });
  const { mirror, solid } = withReflection(items, { a: 0.35 });
  const r = road({ edge: C.cyan });
  const lights = bokehField({
    n: 170,
    box: [0, HZ - 10, W, 24],
    r: [2, 6],
    colors: [
      ['#ffd9a0', 6],
      [C.pink, 2],
      [C.cyan, 2],
    ],
    a: [0.4, 0.95],
    seed: 8,
  });
  const glitter = bokehField({
    n: 420,
    box: [0, HZ + 14, W, 520],
    r: [1.5, 5],
    colors: [
      ['#ffd9a0', 5],
      [C.pink, 3],
      [C.cyan, 3],
      ['#e8dcff', 3],
    ],
    a: [0.15, 0.65],
    seed: 18,
    weight: (x, y) => 1.05 - (y - HZ) / 560,
  });
  return [
    svgLayer(
      sky([
        [0, '#0a0a2c'],
        [0.5, '#1d1c62'],
        [0.82, '#4a2c8a'],
        [1, '#a8488f'],
      ]) +
        stars({ n: 260, box: [0, 0, W, 700], seed: 13, a: [0.25, 0.9], size: [0.5, 1.6], bright: 0.03 }) +
        moonDisc(800, 330, 74) +
        skyline({ seed: 11, h: [18, 150], n: 48, color: '#3b2374' }) +
        haze(C.pink, 0.45, 190) +
        bokeh(lights) +
        // the bay, under the bridge's deck
        vgrad(
          [
            [0, '#6d3a8f'],
            [0.12, '#2c2470'],
            [1, '#0c0c2e'],
          ],
          [0, HZ, W, H - HZ],
        ) +
        skyline({ seed: 11, h: [18, 150], n: 48, color: '#24184f', up: false, base: HZ, a: 0.5 }) +
        bokeh(glitter) +
        `<path d="${quad([-7.6, Z0], [-7.6, 400], [7.6, 400], [7.6, Z0])}" fill="#0f0b22"/>` +
        mirror +
        solid +
        r.over +
        trails() +
        vignette(0.4, C.shade, 0.5),
    ),
  ];
};

/** the seafront: palms wound in lights, the sea and the moon on the left, hotels on the right, a big wheel ahead */
const seafront = () => {
  const wheel = () => {
    const [x, y, r] = [330, 640, 176];
    const spokes = Array.from({ length: 16 }, (_, i) => {
      const a = (Math.PI * 2 * i) / 16;
      return `M${x} ${y}L${r1(x + r * Math.cos(a))} ${r1(y + r * Math.sin(a))}`;
    }).join('');
    const cars = Array.from({ length: 16 }, (_, i) => {
      const a = (Math.PI * 2 * (i + 0.5)) / 16;
      const c = NEON[i % 4];
      const [px, py] = [x + (r + 9) * Math.cos(a), y + (r + 9) * Math.sin(a)];
      return `${glow({ x: px, y: py, rx: 26, color: c, a: 0.8, blend: 'screen' })}<circle cx="${r1(px)}" cy="${r1(py)}" r="6.5" fill="${mix(c, '#ffffff', 0.45)}"/>`;
    }).join('');
    return (
      glow({ x, y, rx: r * 2, color: C.pink, a: 0.35, blend: 'screen' }) +
      `<path d="M${x} ${y}L${x - 74} ${HZ + 6}M${x} ${y}L${x + 74} ${HZ + 6}" stroke="#2a1a5c" stroke-width="11" fill="none"/>` +
      `<path d="${spokes}" stroke="#d6b9ff" stroke-width="1.6" opacity=".6" fill="none"/>` +
      tube(`M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`, C.pink, 4) +
      tube(
        `M${x - r * 0.62} ${y}a${r * 0.62} ${r * 0.62} 0 1 0 ${r * 1.24} 0a${r * 0.62} ${r * 0.62} 0 1 0 ${-r * 1.24} 0`,
        C.cyan,
        2.4,
      ) +
      cars
    );
  };
  const items = [
    ...rows({ sides: [1], seed: 23, h: [13, 26], x0: 11.5, warm: 0.42 }),
    ...[8.5, 13.5, 20, 29, 42, 60, 85].map((z, i) => ({
      z,
      draw: (k) => palm({ side: -1, z, k, seed: 40 + i, h: 8.6 + (i % 3) * 0.7, rim: C.cyan }),
    })),
    ...[10.5, 17, 25, 36, 51, 74].map((z, i) => ({
      z,
      draw: (k) => palm({ side: 1, z, k, seed: 60 + i, h: 8.4 + (i % 2), rim: C.pink }),
    })),
  ];
  const { mirror, solid } = withReflection(items, { a: 0.45 });
  const r = road({ tint: '#51307f', edge: C.amber });
  const glitter = bokehField({
    n: 260,
    box: [0, HZ + 6, 420, 360],
    r: [1.5, 5],
    colors: [
      ['#ffe6f0', 5],
      [C.pink, 3],
      [C.cyan, 2],
    ],
    a: [0.2, 0.75],
    seed: 28,
    weight: (x, y) => 1.1 - (y - HZ) / 380,
  });
  return [
    svgLayer(
      sky([
        [0, '#0d0b33'],
        [0.42, '#3a1f78'],
        [0.76, '#a03a8c'],
        [1, '#ff8a6a'],
      ]) +
        stars({ n: 110, box: [0, 0, W, 420], seed: 23, a: [0.2, 0.7], size: [0.5, 1.4], bright: 0.02 }) +
        hazeTex({
          box: [0, 380, W, 420],
          color: '#ff9ec0',
          a: 0.4,
          freq: [0.0016, 0.011],
          oct: 4,
          seed: 6,
          k: 2.2,
          b: -0.95,
        }) +
        skyline({ seed: 27, x0: 420, x1: 760, n: 16, h: [20, 90], color: '#6a2f7e' }) +
        haze(C.coral, 0.55, 200) +
        vgrad(
          [
            [0, '#d0628f'],
            [0.08, '#5a3590'],
            [0.5, '#1c1750'],
            [1, '#0f0c2c'],
          ],
          [0, HZ, W, H - HZ],
        ) +
        bokeh(glitter) +
        wheel() +
        `<path d="${quad([-9.6, Z0], [-9.6, 400], [60, 400], [60, Z0])}" fill="#17103a"/>` +
        `<path d="${quad([-ROAD, Z0], [-ROAD, 400], [ROAD, 400], [ROAD, Z0])}" fill="#0f0b22"/>` +
        mirror +
        solid +
        r.over +
        trails() +
        vignette(0.4, C.shade, 0.5),
    ),
  ];
};

/** the street of the party: strings of lamps over the road, searchlights, a glow at the end of it */
const party = () => {
  const strings = (k) =>
    [7, 10.5, 15, 21, 29, 40, 55].map((z, n) => {
      const p = (t) => cam.at(-8.4 + 16.8 * t, z, k * (8.6 - 2.2 * Math.sin(Math.PI * t)));
      let s = `<path d="${pts(Array.from({ length: 25 }, (_, i) => p(i / 24)))}" fill="none" stroke="#2a1c52" stroke-width="${r1(Math.max(1, 14 / z))}"/>`;
      for (let i = 1; i < 14; i++) {
        const [x, y] = p(i / 14);
        const c = [C.amber, C.pink, '#fff0d0', C.cyan][(i + n) % 4];
        s += glow({ x, y: y + k * (60 / z), rx: 330 / z, color: c, a: 0.75, blend: 'screen' });
        s += `<circle cx="${r1(x)}" cy="${r1(y + k * (60 / z))}" r="${r1(Math.max(1.6, 62 / z))}" fill="${mix(c, '#ffffff', 0.6)}"/>`;
      }
      return { z, s };
    });
  const items = [
    ...rows({ seed: 31, h: [9, 19], warm: 0.5 }),
    ...[0, 1, 2, 3, 4, 5, 6].map((i) => ({
      z: [7, 10.5, 15, 21, 29, 40, 55][i],
      draw: (k) => strings(k)[i].s,
    })),
    ...[
      [-1, 12.5, 4.6, 3.6, C.pink, 'disc'],
      [1, 17, 5, 4, C.cyan, 'note'],
      [-1, 26, 6, 4.6, C.lime, 'bolt'],
      [1, 34, 6.4, 5, C.amber, 'cup'],
    ].map(([side, z, y, h, color, emblem]) => ({
      z,
      draw: (k) => sign({ side, x: 7.2, z, y, w: 2.4, h, color, emblem, k }),
    })),
  ];
  const { mirror, solid } = withReflection(items, { a: 0.55 });
  const r = road({ edge: C.amber });
  const beams = [
    [470, -112, C.cyan],
    [505, -99, C.pink],
    [540, -90, '#ffe3b0'],
    [575, -81, C.pink],
    [610, -68, C.cyan],
  ];
  return [
    svgLayer(
      sky([
        [0, '#0c0928'],
        [0.5, '#2b1560'],
        [0.85, '#8a2f86'],
        [1, '#ff6f7c'],
      ]) +
        stars({ n: 130, box: [0, 0, W, 520], seed: 33, a: [0.2, 0.7], size: [0.5, 1.3], bright: 0.02 }) +
        beams
          .map(([x, ang, color]) =>
            beam({ x, y: HZ - 6, ang, spread: 6, len: 1050, w0: 6, color, a: 0.55, blur: 9 }),
          )
          .join('') +
        skyline({ seed: 35, x0: 330, x1: 750, n: 16, h: [30, 90], color: '#5e2672' }) +
        haze(C.amber, 0.85, 230) +
        r.under +
        mirror +
        solid +
        r.over +
        haze(C.coral, 0.4, 130) +
        vignette(0.4, C.shade, 0.5),
    ),
  ];
};

const scenes = {
  'scene-boulevard': { paint: boulevard, seed: 401 },
  'scene-tunnel': { paint: tunnel, seed: 402 },
  'scene-bridge': { paint: bridge, seed: 403 },
  'scene-seafront': { paint: seafront, seed: 404 },
  'scene-party': { paint: party, seed: 405 },
};
for (const s of Object.values(scenes)) s.post = { gamma: 0.92, bloom: 0.4, quality: 80 };

await paintScenes({ id: 'night-mission', scenes, background: C.night });
