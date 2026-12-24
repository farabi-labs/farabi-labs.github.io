// The three pillar forms, drawn in real time with three.js.
// site.js loads this file only when a pillar is close to the screen.
import {
  ACESFilmicToneMapping, AmbientLight, BoxGeometry, CanvasTexture, CylinderGeometry,
  DataUtils, DirectionalLight, ExtrudeGeometry, Group, InstancedMesh, LatheGeometry, Mesh,
  MeshPhysicalMaterial, MeshStandardMaterial, OctahedronGeometry, Object3D, PCFShadowMap, Path,
  PerspectiveCamera, PMREMGenerator, RepeatWrapping, Scene, Shape, SphereGeometry, SRGBColorSpace,
  Vector2, WebGLRenderer
} from '../vendor/three/three.custom.min.js';

const TAU = Math.PI * 2;
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const ease = x => { x = clamp(x); return x * x * x * (x * (x * 6 - 15) + 10); };
const mix = (a, b, t) => a + (b - a) * t;

/* Repeatable random numbers, so every visit shows the same composition */
function random(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---------- Materials ---------- */

const drawn = new Map();                     // the forms share these pictures
function canvas(w, h, draw) {
  if (drawn.has(w)) return drawn.get(w);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d', { willReadFrequently: true }), w, h);
  drawn.set(w, c);
  return c;
}

/* Hammered, slightly worn surface for the brass */
function wornTexture() {
  const r = random(7);
  const t = new CanvasTexture(canvas(256, 256, (g, w, h) => {
    g.fillStyle = '#8c8c8c'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 1500; i++) {
      const v = 90 + r() * 110 | 0;
      g.fillStyle = `rgba(${v},${v},${v},${0.05 + r() * 0.13})`;
      g.beginPath(); g.ellipse(r() * w, r() * h, 1 + r() * 9, 1 + r() * 4, r() * 3, 0, TAU); g.fill();
    }
    for (let i = 0; i < 70; i++) {
      g.strokeStyle = `rgba(40,40,40,${r() * 0.25})`; g.lineWidth = 0.6;
      const x = r() * w, y = r() * h, a = r() * TAU, l = 10 + r() * 40;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
    }
  }));
  t.wrapS = t.wrapT = RepeatWrapping;
  return t;
}

/* Darkened patches and pits, as on the film's old brass */
function patinaTexture() {
  const r = random(33), size = 512;
  const t = new CanvasTexture(canvas(size, size, (g, w, h) => {
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, h);
    const spot = (x, y, q, c, a) => {         // drawn on all sides so the texture repeats without a seam
      for (const dx of [-w, 0, w]) for (const dy of [-h, 0, h]) {
        if (x + dx + q < 0 || x + dx - q > w || y + dy + q < 0 || y + dy - q > h) continue;
        const f = g.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, q);
        f.addColorStop(0, `rgba(${c},${a})`); f.addColorStop(1, `rgba(${c},0)`);
        g.fillStyle = f; g.fillRect(x + dx - q, y + dy - q, q * 2, q * 2);
      }
    };
    for (let i = 0; i < 60; i++) spot(r() * w, r() * h, 40 + r() * 90, '92,52,18', 0.1 + r() * 0.2);
    for (let i = 0; i < 260; i++) spot(r() * w, r() * h, 3 + r() * 13, '60,34,14', 0.12 + r() * 0.3);
    for (let i = 0; i < 900; i++) spot(r() * w, r() * h, 1 + r() * 2.4, '38,22,10', 0.3 + r() * 0.4);
  }));
  t.wrapS = t.wrapT = RepeatWrapping; t.repeat.set(0.55, 0.55); t.colorSpace = SRGBColorSpace;
  return t;
}

function materials() {
  const worn = wornTexture(), patina = patinaTexture();
  const brass = (color, roughness = 0.36) => new MeshStandardMaterial({
    color, map: patina, metalness: 1, roughness, roughnessMap: worn, bumpMap: worn, bumpScale: 0.6
  });
  const enamel = color => new MeshPhysicalMaterial({
    color, metalness: 0, roughness: 0.42, clearcoat: 0.5, clearcoatRoughness: 0.3, envMapIntensity: 0.7, bumpMap: worn, bumpScale: 0.22
  });
  return {
    brass: brass('#d6a75f', 0.5), bronze: brass('#a5713c', 0.55), pale: brass('#ecca8a', 0.42),
    lapis: enamel('#17358c'), turquoise: enamel('#1c8a8c'), cream: enamel('#f1e2cc'), navy: enamel('#122a44'),
    worn
  };
}

/* What the metal reflects: a small room of soft lights, blurred in advance by tools/light.html.
   Blurring it in the browser stopped the page for about 0.4 s. In the picture the six sides of the
   room lie next to each other, sharpest row first, with their shared exponents in the lower half. */
const SIZE = 256;                           // the only size this version of three.js draws correctly
let light;
const reflections = () => light ??= (async () => {
  const picture = await createImageBitmap(await (await fetch(new URL('../images/forms/light.webp', import.meta.url))).blob());
  const w = picture.width, h = picture.height / 2, c = document.createElement('canvas');
  c.width = w; c.height = h * 2;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(picture, 0, 0);
  const data = g.getImageData(0, 0, w, h * 2).data, lower = w * h * 4, sides = [];
  for (let size = SIZE, top = 0; top < h; top += size, size /= 2) for (let side = 0; side < 6; side++) {
    if (size > 64) await breathe('light');
    const out = new Uint16Array(size * size * 4);
    for (let y = 0, o = 0; y < size; y++) for (let x = 0; x < size; x++, o += 4) {
      const i = ((top + y) * w + side * size + x) * 4, k = 2 ** (data[lower + i] - 136);
      for (let j = 0; j < 3; j++) out[o + j] = DataUtils.toHalfFloat(data[i + j] * k);
      out[o + 3] = 15360;
    }
    sides.push({ size, side, level: Math.log2(SIZE / size), out });
  }
  return sides;
})();

/* Puts them where three.js expects its own. Written for the version in vendor/three. */
async function environment(renderer) {
  const sides = await reflections(), gl = renderer.getContext(), maker = new PMREMGenerator(renderer);
  maker._setSize(SIZE);
  const { texture } = maker._allocateTarget(), own = renderer.properties.get(texture), cube = gl.TEXTURE_CUBE_MAP;
  own.__webglTexture = gl.createTexture(); own.__webglInit = true;
  renderer.state.bindTexture(cube, own.__webglTexture);
  gl.texStorage2D(cube, texture.mipmaps.length, gl.RGBA16F, SIZE, SIZE);
  gl.texParameteri(cube, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(cube, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  for (const s of sides) gl.texSubImage2D(gl.TEXTURE_CUBE_MAP_POSITIVE_X + s.side, s.level, 0, 0, s.size, s.size, gl.RGBA, gl.HALF_FLOAT, s.out);
  renderer.resetState();
  return texture;
}

/* ---------- Shapes ---------- */

const polygon = (points, Type = Shape) => {
  const s = new Type();
  points.forEach(([x, y], i) => i ? s.lineTo(x, y) : s.moveTo(x, y));
  s.closePath();
  return s;
};
const regular = (n, r, turn = 0) => Array.from({ length: n }, (_, i) => [r * Math.cos(turn + i * TAU / n), r * Math.sin(turn + i * TAU / n)]);

/* Eight-pointed star: two overlapping squares */
const INNER = Math.cos(Math.PI / 4) / Math.cos(Math.PI / 8);
const star = r => Array.from({ length: 16 }, (_, i) => {
  const q = i % 2 ? r * INNER : r;
  return [q * Math.cos(i * TAU / 16), q * Math.sin(i * TAU / 16)];
});
/* The cross left between four such stars */
const cross = r => {
  const a = r * Math.SQRT1_2, b = r - a, out = [];
  const arm = [[0, -r], [-b, -(r - b)], [-b, -b], [-(r - b), -b]];
  for (let k = 0; k < 4; k++) {
    const c = Math.round(Math.cos(-k * Math.PI / 2)), s = Math.round(Math.sin(-k * Math.PI / 2));
    arm.forEach(([x, y]) => out.push([x * c - y * s, x * s + y * c]));
  }
  return out;
};
const scaled = (pts, k) => pts.map(([x, y]) => [x * k, y * k]);

const slab = (shape, depth, bevel = 0.02, curveSegments = 48) => {
  const g = new ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 3, curveSegments });
  g.translate(0, 0, -depth / 2);
  return g;
};

function frame(outer, inner, depth, bevel) {
  const s = polygon(outer);
  s.holes.push(polygon(inner.slice().reverse(), Path));
  return slab(s, depth, bevel);
}

/* Round ring with engraved divisions on its face */
function ring(M, rIn, rOut, depth, { ticks = 0, material = M.brass, marks = 0 } = {}) {
  const b = Math.min(0.018, (rOut - rIn) / 6), d = depth / 2;
  const profile = [[rIn, -d + b], [rIn + b, -d], [rOut - b, -d], [rOut, -d + b], [rOut, d - b], [rOut - b, d], [rIn + b, d], [rIn, d - b], [rIn, -d + b]];
  const pts = [];
  profile.forEach(([x, y], i) => {           // double points keep the edges crisp
    pts.push(new Vector2(x, y));
    if (i && i < profile.length - 1) pts.push(new Vector2(x + 1e-5, y));
  });
  const g = new LatheGeometry(pts, 180);
  g.rotateX(Math.PI / 2);
  const mesh = new Mesh(g, material);
  if (ticks) mesh.add(divisions(M, rIn, rOut, d, ticks, marks));
  return mesh;
}

/* Engraved lines are thin dark inlays, cheap to draw as one instanced mesh */
function divisions(M, rIn, rOut, z, ticks, marks) {
  const w = rOut - rIn, group = new Group();
  const lines = new InstancedMesh(new BoxGeometry(1, 1, 0.004), M.ink, ticks * 2);
  const o = new Object3D();
  for (let side = 0; side < 2; side++) for (let i = 0; i < ticks; i++) {
    const long = i % 10 === 0 ? 0.5 : i % 5 === 0 ? 0.36 : 0.22, a = i / ticks * TAU, r = rOut - w * 0.1 - w * long / 2;
    o.position.set(Math.cos(a) * r, Math.sin(a) * r, side ? -z : z);
    o.rotation.set(0, 0, a);
    o.scale.set(w * long, i % 5 ? 0.0075 : 0.012, 1);
    o.updateMatrix(); lines.setMatrixAt(side * ticks + i, o.matrix);
  }
  group.add(lines);
  if (marks) {
    const m = new InstancedMesh(slab(polygon(star(w * 0.13)), 0.004, 0.002), M.ink, marks);
    for (let i = 0; i < marks; i++) {
      const a = (i + 0.5) / marks * TAU;
      o.position.set(Math.cos(a) * (rIn + w * 0.24), Math.sin(a) * (rIn + w * 0.24), z);
      o.rotation.set(0, 0, a); o.scale.setScalar(1); o.updateMatrix(); m.setMatrixAt(i, o.matrix);
    }
    group.add(m);
  }
  return group;
}

/* A gear whose teeth mesh with any other gear of the same module */
function gearShape(teeth, module) {
  const r = teeth * module / 2, tip = r + module * 0.92, root = r - module * 1.12, p = TAU / teeth, pts = [];
  for (let i = 0; i < teeth; i++) {
    const a = i * p;
    for (const [da, q] of [[-0.3, root], [-0.235, r], [-0.12, tip], [0.12, tip], [0.235, r], [0.3, root]]) pts.push([q * Math.cos(a + da * p), q * Math.sin(a + da * p)]);
  }
  return { shape: polygon(pts), r, root };
}
const circlePath = (r, x = 0, y = 0) => { const p = new Path(); p.absarc(x, y, r, 0, TAU, true); return p; };

/* ---------- 1. Modular intelligence: parts that lock into a whole ---------- */

function modular(M) {
  const root = new Group(), R = 0.5, r = random(21), pieces = [];
  const add = (kind, x, y) => pieces.push({ kind, x: x * 2 * R, y: y * 2 * R });
  /* A broad field with an open edge: there is always room for another piece */
  const field = (kind, half) => {
    for (let i = -7 + half; i <= 7; i++) for (let j = -3 + half; j <= 2; j++) {
      const edge = Math.abs(i) > 4.6 || j > 1.6;
      if (!edge || r() > 0.24) add(kind, i, j);
    }
  };
  field('star', 0); field('cross', 0.5);

  const kinds = {
    star: [
      [slab(polygon(scaled(star(R), 0.975)), 0.16, 0.022), M.brass],
      [slab(polygon(scaled(star(R), 0.8)), 0.2, 0.014), M.lapis],
      [slab(polygon(star(R * 0.36)), 0.25, 0.018), M.pale]
    ],
    cross: [
      [slab(polygon(scaled(cross(R), 0.965)), 0.16, 0.022), M.bronze],
      [slab(polygon(scaled(cross(R), 0.8)), 0.2, 0.014), M.turquoise],
      [slab(polygon(regular(4, R * 0.17)), 0.25, 0.014), M.cream]
    ]
  };
  const meshes = {};
  for (const k in kinds) {
    const list = pieces.filter(p => p.kind === k);
    list.forEach((p, i) => { p.index = i; });
    meshes[k] = kinds[k].map(([g, m]) => { const im = new InstancedMesh(g, m, list.length); im.castShadow = im.receiveShadow = true; im.frustumCulled = false; root.add(im); return im; });
  }
  pieces.forEach(p => {                       // they arrive from the front, below the heading
    p.delay = Math.abs(p.x) / 7 * 0.22 + (2 - p.y) / 4 * 0.1 + r() * 0.16;
    p.from = [p.x + (r() - 0.5) * 2.6, p.y - 2.4 - r() * 3.6, r() * 1.1];
    p.spin = [(r() - 0.5) * 3.4, (r() - 0.5) * 3.4, (r() - 0.5) * 3];
  });
  const near = (x, y) => pieces.reduce((best, p, i) => Math.hypot(p.x - x, p.y - y) < Math.hypot(pieces[best].x - x, pieces[best].y - y) ? i : best, 0);
  const order = [[1, 0], [-1.5, 0.5], [0, -1], [2.5, -0.5], [-1, 1], [0.5, 0.5], [-2, -1], [2, 1]].map(([x, y]) => near(x, y)), o = new Object3D();
  return {
    root, size: 4.4,
    pose(progress, time) {
      const n = time / 3.6, turn = Math.floor(n), f = n - turn, lift = Math.sin(clamp((f - 0.12) / 0.76) * Math.PI) ** 2;
      const flip = ease((f - 0.22) / 0.56) * Math.PI / 2;
      pieces.forEach((p, i) => {
        const t = ease((progress * 1.5 - p.delay) / 1), q = 1 - t, moving = progress > 0.97 && i === order[turn % order.length];
        o.position.set(mix(p.from[0], p.x, t), mix(p.from[1], p.y, t), p.from[2] * q + (moving ? lift * 0.62 : 0));
        o.rotation.set(p.spin[0] * q, p.spin[1] * q, p.spin[2] * q + (moving ? flip : 0));
        o.updateMatrix();
        meshes[p.kind].forEach(m => m.setMatrixAt(p.index, o.matrix));
      });
      for (const k in meshes) meshes[k].forEach(m => { m.instanceMatrix.needsUpdate = true; });
      root.rotation.set(-0.86 + Math.sin(time * 0.21) * 0.04, Math.sin(time * 0.17) * 0.04, 0.2 + Math.sin(time * 0.11) * 0.07);
    }
  };
}

/* ---------- 2. Compute-efficient agency: one small gear moves the instrument ---------- */

function efficient(M) {
  const root = new Group(), mod = 0.074, layers = [];
  const put = (obj, z, spread) => { obj.traverse(c => { if (c.isMesh) c.castShadow = c.receiveShadow = true; }); root.add(obj); layers.push({ obj, z, spread }); return obj; };

  put(new Mesh(slab(polygon(regular(96, 1.86)), 0.05, 0.015), M.navy), -0.26, -0.9);
  const limb = put(ring(M, 1.8, 2.2, 0.2, { ticks: 180, marks: 24 }), -0.08, -0.35);

  /* The hanger at the top of an astrolabe */
  const crown = new Shape();
  crown.moveTo(-0.62, 0); crown.bezierCurveTo(-0.5, 0.2, -0.34, 0.12, -0.3, 0.3); crown.bezierCurveTo(-0.24, 0.52, -0.1, 0.42, 0, 0.62);
  crown.bezierCurveTo(0.1, 0.42, 0.24, 0.52, 0.3, 0.3); crown.bezierCurveTo(0.34, 0.12, 0.5, 0.2, 0.62, 0); crown.closePath();
  crown.holes.push(polygon(star(0.1).map(([x, y]) => [x, y + 0.24]).reverse(), Path));
  const throne = new Mesh(slab(crown, 0.12, 0.016), M.brass); throne.position.y = 2.1; limb.add(throne);
  const loop = ring(M, 0.12, 0.17, 0.05); loop.position.set(0, 2.84, 0); loop.rotation.y = 0.9; limb.add(loop);

  const gear = (teeth, depth, material, holes) => {
    const g = gearShape(teeth, mod);
    holes(g.shape, g);
    const m = new Mesh(slab(g.shape, depth, 0.009, 24), material);
    m.userData = { teeth, r: g.r };
    return m;
  };
  /* Great wheel with pierced star tracery */
  const great = put(gear(42, 0.09, M.brass, (s, g) => {
    for (let i = 0; i < 8; i++) {
      const a = i * TAU / 8 + TAU / 16, q = g.root * 0.66;
      s.holes.push(polygon([[0.52, 0], [0.86, 0.2], [0.74, 0], [0.86, -0.2]].map(([k, w]) => [Math.cos(a + w) * k * g.root * 0.98, Math.sin(a + w) * k * g.root * 0.98]).reverse(), Path));
      s.holes.push(circlePath(0.06, Math.cos(a + TAU / 16) * q, Math.sin(a + TAU / 16) * q));
    }
  }), 0.1, 0.2);
  const rosette = new Mesh(slab(polygon(star(0.56)), 0.06, 0.012), M.lapis); rosette.position.z = 0.06; great.add(rosette);
  const rosette2 = new Mesh(slab(polygon(star(0.34)), 0.06, 0.012), M.pale); rosette2.position.z = 0.1; great.add(rosette2);

  const middle = put(gear(18, 0.09, M.bronze, s => { for (let i = 0; i < 6; i++) s.holes.push(circlePath(0.11, Math.cos(i * TAU / 6) * 0.36, Math.sin(i * TAU / 6) * 0.36)); }), 0.1, 0.75);
  const small = put(gear(9, 0.2, M.turquoise, () => {}), 0.14, 1.5);
  const cap = new Mesh(slab(polygon(star(0.15)), 0.06, 0.01), M.pale); cap.position.z = 0.13; small.add(cap);

  /* The wheels sit inside the ring; each centre is one pitch distance from the next */
  const centre = [0.17, 0.05], a1 = Math.PI + 0.62, a2 = Math.PI - 0.5;
  const at = (from, a, d) => [from[0] + Math.cos(a) * d, from[1] + Math.sin(a) * d];
  great.position.set(...centre, 0);
  const mid = at(centre, a1, great.userData.r + middle.userData.r); middle.position.set(...mid, 0);
  const sm = at(mid, a2, middle.userData.r + small.userData.r); small.position.set(...sm, 0);

  /* The pointer answers to the great wheel */
  const hand = new Shape();
  hand.moveTo(-0.62, -0.05); hand.lineTo(-0.2, -0.1); hand.lineTo(0, -0.16); hand.lineTo(0.3, -0.1); hand.lineTo(1.72, -0.012); hand.lineTo(1.72, 0.012);
  hand.lineTo(0.3, 0.1); hand.lineTo(0, 0.16); hand.lineTo(-0.2, 0.1); hand.lineTo(-0.62, 0.05); hand.closePath();
  const pointer = put(new Group(), 0.33, 2.1);
  pointer.add(new Mesh(slab(hand, 0.05, 0.012), M.pale));
  const boss = new Mesh(new SphereGeometry(0.12, 32, 20), M.brass); boss.scale.z = 0.7; boss.position.z = 0.05; pointer.add(boss);
  pointer.traverse(c => { if (c.isMesh) c.castShadow = c.receiveShadow = true; });
  pointer.position.set(...centre, 0);

  return {
    root, size: 5.9,
    pose(progress, time) {
      const t = ease(progress * 1.12), q = 1 - t, drive = time * 0.62 + t * 5;
      layers.forEach(l => { l.obj.position.z = l.z + l.spread * q; });
      const follow = (theta, a, n1, n2) => a + Math.PI + Math.PI / n2 - n1 / n2 * (theta - a);
      small.rotation.z = drive;
      middle.rotation.z = follow(drive, a2 + Math.PI, 9, 18);
      great.rotation.z = follow(middle.rotation.z, a1 + Math.PI, 18, 42);
      pointer.rotation.z = great.rotation.z + 1.1;
      limb.rotation.z = 0;
      root.rotation.set(-0.42 - q * 0.4 + Math.sin(time * 0.23) * 0.03, -0.4 - q * 0.45 + Math.sin(time * 0.19) * 0.07, -0.05);
    }
  };
}

/* ---------- 3. Hardware adaptability: the same core, level in any frame ---------- */

function adaptable(M) {
  const root = new Group(), outer = new Group(), eight = new Group(), square = new Group(), core = new Group();
  root.add(outer, core); outer.add(eight); eight.add(square);
  outer.add(ring(M, 1.98, 2.26, 0.2, { ticks: 120, marks: 12 }));

  const T = Math.PI / 8;
  eight.add(new Mesh(frame(regular(8, 1.86, T), regular(8, 1.58, T), 0.18, 0.02), M.turquoise));
  eight.add(new Mesh(frame(regular(8, 1.8, T), regular(8, 1.64, T), 0.215, 0.008), M.brass));
  const Q = Math.PI / 4;
  square.add(new Mesh(frame(regular(4, 1.4, Q), regular(4, 1.12, Q), 0.18, 0.02), M.bronze));
  square.add(new Mesh(frame(regular(4, 1.34, Q), regular(4, 1.18, Q), 0.21, 0.008), M.pale));

  const pin = (parent, a, r0, r1) => { for (const s of [0, Math.PI]) {
    const p = new Mesh(new CylinderGeometry(0.045, 0.045, r1 - r0, 20), M.pale);
    p.position.set(Math.cos(a + s) * (r0 + r1) / 2, Math.sin(a + s) * (r0 + r1) / 2, 0); p.rotation.z = a + s + Math.PI / 2; parent.add(p);
  } };
  pin(outer, 0, 1.68, 2.04);
  pin(eight, Math.PI / 2, 0.95, 1.52);

  /* Cube and octahedron, each the other's dual, share one centre */
  const cube = new Mesh(slab(polygon(regular(4, 0.545, Q)), 0.73, 0.02), M.lapis);
  const octa = new Mesh(new OctahedronGeometry(0.78, 0), M.brass);
  core.add(cube, octa);
  root.traverse(c => { if (c.isMesh) c.castShadow = c.receiveShadow = true; });

  return {
    root, size: 5.3,
    pose(progress, time) {
      const t = ease(progress * 1.1), q = 1 - t;
      outer.rotation.set(0.1 + q * 1.2, -0.5 + Math.sin(time * 0.2) * 0.35 - q * 1.6, 0.18);
      eight.rotation.x = 0.75 + time * 0.31 - q * 2.4;
      square.rotation.y = 0.9 + time * 0.43 + q * 3;
      core.rotation.set(0.42, 0.62 + time * 0.12, 0);
      core.scale.setScalar(mix(0.55, 1, t));
      root.rotation.set(0.06, 0, 0);
    }
  };
}

/* ---------- Stage ---------- */

const forms = { modular, efficient, adaptable };

/* Starting a form is split into short pieces of work with a break after each,
   so that scrolling stays smooth while it gets ready. */
const breathe = label => { performance.mark?.(`form:${label}`); return new Promise(done => setTimeout(done)); };

/* stage: element the canvas fills. box: element inside it that the form is centred on and sized to. */
export async function mount(stage, box, name, { still = false, animate = true } = {}) {
  const renderer = new WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance', preserveDrawingBuffer: still });
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  renderer.setClearColor(0, 0);

  await breathe('renderer');
  wornTexture(); await breathe('worn');
  patinaTexture(); await breathe('patina');
  const DISTANCE = 13, scene = new Scene(), camera = new PerspectiveCamera(26, 1, 1, 60), M = materials();
  camera.position.z = DISTANCE;
  M.ink = new MeshStandardMaterial({ color: '#2a1a08', metalness: 0.4, roughness: 0.8 });
  scene.environment = await environment(renderer);
  await breathe('environment');
  scene.add(new AmbientLight('#ffffff', 0.25));
  const sun = new DirectionalLight('#fff0da', 2.6);
  sun.position.set(name === 'efficient' ? 4.5 : -3.5, 5, 6.5); sun.castShadow = true; sun.shadow.mapSize.set(1024, 1024);
  const reach = name === 'modular' ? 8 : 4;
  Object.assign(sun.shadow.camera, { left: -reach, right: reach, top: 4, bottom: -4, near: 1, far: 18 });
  sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.02; sun.shadow.radius = 3;
  scene.add(sun);

  const form = forms[name](M), tilt = new Group();
  tilt.add(form.root); scene.add(tilt);
  await breathe('geometry');
  form.pose(0, 0);
  /* One material at a time: compiling them together holds up the whole page */
  const seen = new Set(), meshes = [];
  scene.traverse(o => { const key = o.isMesh && o.material.uuid + !!o.isInstancedMesh; if (key && !seen.has(key)) { seen.add(key); meshes.push(o); } });
  for (const mesh of meshes) { await renderer.compileAsync(mesh, camera, scene); await breathe('material'); }
  await breathe('compile');

  let limit = 1.75, ratio = 1, progress = 0, time = 0;
  const draw = (p, t) => { form.pose(p, t); renderer.render(scene, camera); };
  const resize = () => {
    const s = stage.getBoundingClientRect(), b = box.getBoundingClientRect(), w = Math.round(s.width), h = Math.round(s.height);
    if (!w || !h || !b.height) return;
    ratio = still ? 1 : Math.min(devicePixelRatio || 1, limit, Math.sqrt(2.8e6 / (w * h)));
    renderer.setPixelRatio(ratio); renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.fov = 360 / Math.PI * Math.atan(form.size * h / b.height / 2 / DISTANCE);
    camera.setViewOffset(w, h, w / 2 - (b.left - s.left + b.width / 2), h / 2 - (b.top - s.top + b.height / 2), w, h);
    draw(progress, time);
  };

  let last = 0, id = 0, slow = 0, frames = 0, px = 0, py = 0, moving = animate;
  const stats = { frames: 0, start: 0 };
  const target = () => {                      // 0 as the form enters, 1 when its middle nears the middle of the screen
    const b = box.getBoundingClientRect();
    return clamp((innerHeight - b.top) / (innerHeight * 0.42 + b.height * 0.5));
  };
  if (!still) addEventListener('pointermove', e => { px = e.clientX / innerWidth - 0.5; py = e.clientY / innerHeight - 0.5; }, { passive: true });

  const step = now => {
    const dt = last ? now - last : 16; last = now;
    if (moving) time += Math.min(dt, 60) / 1000;
    const goal = target();
    progress += (goal - progress) * (1 - Math.exp(-dt / 160));
    if (moving) { tilt.rotation.y += (px * 0.2 - tilt.rotation.y) * 0.05; tilt.rotation.x += (py * 0.12 - tilt.rotation.x) * 0.05; }
    draw(progress, time);
    stats.frames++;
    /* Drop resolution on machines that cannot keep up */
    if (++frames > 20 && dt > 26) slow++;
    if (frames === 80) { if (slow > 30 && ratio > 0.75) { limit = Math.max(0.75, ratio * 0.75); resize(); } frames = 0; slow = 0; }
    /* When paused, draw only while scrolling moves the parts */
    id = moving || Math.abs(goal - progress) > 0.001 ? requestAnimationFrame(step) : 0;
  };
  const run = () => { if (!id) { last = 0; stats.frames = 0; stats.start = performance.now(); id = requestAnimationFrame(step); } };
  let visible = false;
  addEventListener('scroll', () => { if (visible && !moving) run(); }, { passive: true });

  if (still) { progress = 1; time = 1.8; }
  stage.append(renderer.domElement);
  resize();
  await breathe('draw');
  if (!still) new ResizeObserver(resize).observe(stage);
  return {
    stats, draw,
    info: () => ({ calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, ratio, size: [renderer.domElement.width, renderer.domElement.height] }),
    show(on) { visible = on; if (on) run(); else { cancelAnimationFrame(id); id = 0; } },
    move(on) { moving = on; if (visible) run(); }
  };
}
