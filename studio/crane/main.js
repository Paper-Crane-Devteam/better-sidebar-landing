// Hero crane for the Paper Crane Dev studio home.
// Bundled by scripts/build-crane.mjs into studio/crane.js.
//
// The crane model is built in Blender (design/crane/build_crane.py) with
// proportions fitted to the brand mark, and embedded as a GLB.
// A low-poly origami crane made of dark iridescent metal on a paper page.
// It folds itself out of a flat square, then hovers and flaps; it turns its
// head toward the pointer; a click shatters it into shards that circle once
// and fold back together. All colours come from the --crane-* CSS tokens.
import {
  WebGLRenderer, Scene, PerspectiveCamera, Group, Mesh, BufferGeometry, BufferAttribute,
  MeshPhysicalMaterial, MeshBasicMaterial, PlaneGeometry, PMREMGenerator,
  Color, Vector3, Vector2, Quaternion, Euler, Raycaster, DirectionalLight, AmbientLight,
  InstancedMesh, Object3D, Points, PointsMaterial, CanvasTexture, DoubleSide,
  NeutralToneMapping, SRGBColorSpace, Clock, MathUtils, EquirectangularReflectionMapping, Matrix4
} from 'three';
// crane.json is exported by design/crane/build_crane.py --json.
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import model from './crane.json';
import fit from '../../design/crane/fit.json';

const fig = document.querySelector('.hero-mark');
if (fig) init();

function init() {
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const small = matchMedia('(max-width: 960px)').matches;

  let renderer;
  try {
    renderer = new WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  } catch (e) {
    return; // keep the static crane-mark image
  }
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.setClearColor(0x000000, 0);
  // Khronos PBR Neutral keeps saturated paper colours saturated (ACES
  // pulls hot pinks and oranges toward salmon).
  renderer.toneMapping = NeutralToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.outputColorSpace = SRGBColorSpace;

  const css = getComputedStyle(document.documentElement);
  const tok = (name) => new Color(css.getPropertyValue(name).trim());
  const C = {
    ink: tok('--crane-ink'),
    deep: tok('--crane-deep'),
    mid: tok('--crane-mid'),
    lit: tok('--crane-lit'),
    gold: tok('--crane-gold'),
    cyan: tok('--crane-cyan'),
    paper: tok('--paper-2'),
  };

  // ---------- Stage ----------
  const stage = document.createElement('div');
  stage.className = 'crane-stage';
  const canvas = renderer.domElement;
  canvas.className = 'crane-gl';
  stage.appendChild(canvas);
  fig.insertBefore(stage, fig.firstChild);

  const scene = new Scene();
  const camera = new PerspectiveCamera(30, 1, 0.1, 50);
  camera.position.set(0, 0, 5.8);

  // ---------- Environment: a painted sky of the palette ----------
  // Seen only in the pearl coat's reflections: a soft glint of the palette
  // on facets that turn toward it, while the paper colour itself stays put.
  {
    const W = 1024, Hh = 512;
    const c = document.createElement('canvas');
    c.width = W; c.height = Hh;
    const g = c.getContext('2d');
    const hues = [C.mid, C.lit, C.gold, C.lit, C.mid, C.deep, C.cyan, C.deep, C.mid];
    const hx = g.createLinearGradient(0, 0, W, 0);
    hues.forEach((col, i) => hx.addColorStop(i / (hues.length - 1), '#' + col.getHexString()));
    g.fillStyle = hx; g.fillRect(0, 0, W, Hh);
    // darken toward the floor, brighten toward the sky
    const vy = g.createLinearGradient(0, 0, 0, Hh);
    vy.addColorStop(0, 'rgba(255,250,240,0.35)');
    vy.addColorStop(0.45, 'rgba(0,0,0,0)');
    vy.addColorStop(0.62, 'rgba(10,8,30,0.55)');
    vy.addColorStop(1, 'rgba(10,8,30,0.95)');
    g.fillStyle = vy; g.fillRect(0, 0, W, Hh);
    // a few soft boxes for crisp glints on the creases
    const glint = (x, y, rx, ry, a) => {
      const r = g.createRadialGradient(x, y, 0, x, y, rx);
      r.addColorStop(0, `rgba(255,252,245,${a})`); r.addColorStop(1, 'rgba(255,252,245,0)');
      g.save(); g.translate(x, y); g.scale(1, ry / rx); g.translate(-x, -y);
      g.fillStyle = r; g.beginPath(); g.arc(x, y, rx, 0, Math.PI * 2); g.fill(); g.restore();
    };
    glint(W * 0.18, Hh * 0.22, 90, 40, 1);
    glint(W * 0.62, Hh * 0.3, 70, 30, 0.9);
    glint(W * 0.86, Hh * 0.18, 50, 50, 0.8);
    const tex = new CanvasTexture(c);
    tex.mapping = EquirectangularReflectionMapping;
    tex.colorSpace = SRGBColorSpace;
    const pmrem = new PMREMGenerator(renderer);
    scene.environment = pmrem.fromEquirectangular(tex).texture;
    pmrem.dispose();
    tex.dispose();
  }
  const key = new DirectionalLight(C.gold, 1.4);
  key.position.set(-3, 4, 5);
  scene.add(key);
  const rim = new DirectionalLight(C.cyan, 1.2);
  rim.position.set(3, 1, -4);
  scene.add(rim);
  scene.add(new AmbientLight(C.deep, 0.4));

  // ---------- Crane geometry ----------
  // Triangles from the Blender model, in Y-up space: crane faces -x, wings
  // spread along ±z, y is up. Paper thickness and bevelled edges are in the
  // mesh, so creases catch light without drawn gaps.
  const v = (x, y, z) => new Vector3(x, y, z);
  const faces = []; // { p: [Vector3 x3], part, panel, inset }
  const pv = model.pivots;
  const A = v(...pv.pivot_neck), H = v(...pv.pivot_hinge), T = v(...pv.pivot_tail), D = v(...pv.pivot_head);
  for (const [name, pa] of Object.entries(model.parts)) {
    const part = name.startsWith('wing') ? 'wing' : name;
    const panel = faces.length;
    for (let i = 0; i < pa.length; i += 9) {
      faces.push({ p: [0, 3, 6].map((j) => v(pa[i + j], pa[i + j + 1], pa[i + j + 2])), part, panel, inset: 0 });
    }
  }
  for (let i = faces.length - 1; i >= 0; i--) {
    const [a, b, c] = faces[i].p;
    if (b.clone().sub(a).cross(c.clone().sub(a)).lengthSq() < 1e-8) faces.splice(i, 1);
  }
  // Centre and fit into a unit sphere.
  {
    const min = v(1e9, 1e9, 1e9), max = v(-1e9, -1e9, -1e9);
    faces.forEach(f => f.p.forEach(p => { min.min(p); max.max(p); }));
    const c = min.clone().add(max).multiplyScalar(0.5);
    let r = 0;
    faces.forEach(f => f.p.forEach(p => { r = Math.max(r, p.distanceTo(c)); }));
    faces.forEach(f => f.p.forEach(p => p.sub(c).divideScalar(r)));
    [A, H, T, D].forEach(p => p.sub(c).divideScalar(r));
  }
  const F = faces.length;
  faces.forEach((f, i) => {
    f.c = f.p[0].clone().add(f.p[1]).add(f.p[2]).divideScalar(3);
    // explosion parameters
    f.dir = f.c.clone().normalize().add(v(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(0.6)).normalize();
    f.axis = v(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
    f.spin = (Math.random() < 0.5 ? -1 : 1) * (1 + Math.random() * 1.5) * Math.PI * 2;
  });

  // Base orientation of the crane inside the scene.
  // Matches the brand mark: head on the left, tail rising behind on the right.
  // Azimuth comes from the fit to the mark (design/crane/fit.json). The fit's
  // elevation is nearly level, which in 3D hides the far wing behind the
  // body; the mark is drawn with both wings laid open, so look down a bit.
  const az = MathUtils.degToRad(fit.params.az + 5), el = MathUtils.degToRad(24);
  const camDir = v(-Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
  const baseQ = new Quaternion().setFromRotationMatrix(new Matrix4().lookAt(camDir, v(0, 0, 0), v(0, 1, 0))).invert();

  // ---------- Fold intro: the last steps of folding a real crane ----------
  // It starts as a bird base: wings standing up together, neck and tail
  // hanging below. Then, as you would fold one: reverse-fold the tail up,
  // reverse-fold the neck up, reverse-fold the head, fold the wings down.
  // Each part turns rigidly about its own fold line, so it reads as paper.
  const dirAng = (part, P) => {
    let far = null, d = -1;
    faces.forEach(f => { if (f.part === part) f.p.forEach(p => { const k = p.distanceTo(P); if (k > d) { d = k; far = p; } }); });
    return Math.atan2(far.y - P.y, far.x - P.x);
  };
  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const deg = MathUtils.degToRad;
  const neckRest = dirAng('neck', A), tailRest = dirAng('tail', T), headRest = dirAng('head', D);
  // Down, leaning in, so the bird base reads as one narrow diamond. The neck
  // swings down through the front, the tail through the back.
  const NECK_OPEN = deg(-80) - neckRest + Math.PI * 2 * (deg(-80) - neckRest < 0 ? 1 : 0);
  const TAIL_OPEN = deg(-100) - tailRest - Math.PI * 2 * (deg(-100) - tailRest > 0 ? 1 : 0);
  const HEAD_OPEN = wrap(neckRest - headRest);   // head straight in line with the neck
  const WING_OPEN = deg(98);                      // wings up, a little apart
  const STEPS = {                                 // [start, duration] in seconds
    tail: [0.35, 0.75], neck: [0.75, 0.75], head: [1.4, 0.45], wing: [1.75, 0.85],
  };

  // Ombré paper, coloured by where each point sits on the crane, so
  // neighbouring facets share a colour and the form stays readable.
  // Warm wings against cool neck and tail: hue contrast across the bird,
  // dark indigo roots against bright tips: value contrast along each part.
  //   wings       magenta at the hinge -> persimmon -> gold at the tips
  //   body        magenta -> violet toward the keel
  //   neck, tail  indigo at the base -> cyan at the tip
  //   head        persimmon -> gold beak, a warm accent on the cool neck
  const ramp = (stops, t) => {
    t = MathUtils.clamp(t, 0, 1) * (stops.length - 1);
    const i = Math.min(Math.floor(t), stops.length - 2);
    return stops[i].clone().lerp(stops[i + 1], t - i);
  };
  const violet = C.deep.clone().lerp(C.mid, 0.45);
  const RAMP = {
    wing: [C.mid.clone().lerp(C.deep, 0.3), C.mid, C.lit, C.gold],   // deeper berry on the back
    body: [C.mid, violet],
    neck: [C.deep, C.deep.clone().lerp(C.cyan, 0.55), C.cyan],
    tail: [C.deep, C.deep.clone().lerp(C.cyan, 0.55), C.cyan],
    head: [C.lit, C.gold],
  };
  const reach = {}; // farthest distance from each part's root, to normalise t
  const rootOf = { wing: null, body: null, neck: A, tail: T, head: D };
  const tOf = (part, p) => {
    if (part === 'wing') return Math.abs(p.z - H.z);
    if (part === 'body') return H.y - p.y;
    return p.distanceTo(rootOf[part]);
  };
  faces.forEach(f => f.p.forEach(p => { reach[f.part] = Math.max(reach[f.part] || 1e-6, tOf(f.part, p)); }));
  const colors = new Float32Array(F * 9);
  faces.forEach((f, i) => {
    for (let j = 0; j < 3; j++) {
      const t = tOf(f.part, f.p[j]) / reach[f.part];
      ramp(RAMP[f.part], t).toArray(colors, i * 9 + j * 3);
    }
  });
  const geo = new BufferGeometry();
  const posArr = new Float32Array(F * 9);
  geo.setAttribute('position', new BufferAttribute(posArr, 3));
  geo.setAttribute('color', new BufferAttribute(colors, 3));

  const mat = new MeshPhysicalMaterial({
    color: 0xffffff,
    vertexColors: true,
    metalness: 0,
    roughness: 0.42,
    sheen: 0.25,
    sheenRoughness: 0.35,
    sheenColor: C.gold,
    iridescence: 0.7,
    iridescenceIOR: 1.35,
    iridescenceThicknessRange: [260, 520],
    clearcoat: 0.5,
    clearcoatRoughness: 0.25,
    envMapIntensity: 1.1,
    flatShading: true,
    side: DoubleSide,
    polygonOffset: true,        // push faces back so the crease lines win the depth test
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
  // Dyed paper glows a little in its own colour, so facets turned away from
  // the light stay saturated instead of sinking into grey-brown.
  mat.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>',
      '#include <emissivemap_fragment>\n  totalEmissiveRadiance += vColor.rgb * 0.32;');
  };
  const crane = new Mesh(geo, mat);
  const rig = new Group();      // pointer tilt + float
  rig.add(crane);
  crane.quaternion.copy(baseQ);
  scene.add(rig);

  // ---------- Creases ----------
  // Every sharp edge of the rest model (folds, the spine, the paper's cut
  // edges) gets a thin pale line: the white core of dyed paper showing where
  // it bends. Edges are stored as (face, vertex, vertex) so the lines follow
  // the folding, flapping and the burst for free.
  const edges = [];
  {
    const key = (p) => `${p.x.toFixed(3)},${p.y.toFixed(3)},${p.z.toFixed(3)}`;
    const map = new Map();
    faces.forEach((f, fi) => {
      const n = f.p[1].clone().sub(f.p[0]).cross(f.p[2].clone().sub(f.p[0])).normalize();
      for (let j = 0; j < 3; j++) {
        const a = key(f.p[j]), b = key(f.p[(j + 1) % 3]);
        const k = a < b ? a + '|' + b : b + '|' + a;
        if (!map.has(k)) map.set(k, []);
        map.get(k).push({ fi, j0: j, j1: (j + 1) % 3, n });
      }
    });
    const COS = Math.cos(MathUtils.degToRad(28));
    for (const list of map.values()) {
      const sharp = list.length === 1 || list.some((e) => Math.abs(e.n.dot(list[0].n)) < COS);
      if (sharp) edges.push(list[0]);
    }
  }
  const creaseGeo = new LineSegmentsGeometry();
  creaseGeo.setPositions(new Float32Array(edges.length * 6));
  const creaseMat = new LineMaterial({
    color: C.paper.clone().lerp(new Color(1, 1, 1), 0.6), linewidth: small ? 1.1 : 1.3,
    transparent: true, opacity: 0.8, depthWrite: false,
  });
  const creases = new LineSegments2(creaseGeo, creaseMat);
  creases.frustumCulled = false;
  crane.add(creases);
  const creaseArr = creaseGeo.attributes.instanceStart.data.array;
  function updateCreases() {
    for (let i = 0; i < edges.length; i++) {
      const e = edges[i], o = e.fi * 9;
      for (let c = 0; c < 3; c++) {
        creaseArr[i * 6 + c] = posArr[o + e.j0 * 3 + c];
        creaseArr[i * 6 + 3 + c] = posArr[o + e.j1 * 3 + c];
      }
    }
    creaseGeo.attributes.instanceStart.data.needsUpdate = true;
  }

  // Soft coloured contact shadow, so the crane hovers over the page.
  const shadowTex = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd; g.fillRect(0, 0, 128, 128);
    return new CanvasTexture(c);
  })();
  const shadow = new Mesh(new PlaneGeometry(2.6, 0.42), new MeshBasicMaterial({
    map: shadowTex, color: C.deep, transparent: true, opacity: 0, depthWrite: false, toneMapped: false,
  }));
  shadow.position.set(0.05, -1.18, -0.6);
  scene.add(shadow);

  // ---------- Shards for the click burst ----------
  const SHARDS = small ? 140 : 320;
  const shardGeo = new BufferGeometry();
  shardGeo.setAttribute('position', new BufferAttribute(new Float32Array([0, 0.06, 0, -0.04, -0.03, 0, 0.05, -0.035, 0]), 3));
  shardGeo.computeVertexNormals();
  const shardMat = new MeshPhysicalMaterial({
    color: 0xffffff, metalness: 0, roughness: 0.4, sheen: 0.6, sheenColor: C.gold,
    iridescence: 0.7, iridescenceIOR: 1.35, iridescenceThicknessRange: [260, 520], envMapIntensity: 1.1, side: DoubleSide, flatShading: true,
  });
  const shards = new InstancedMesh(shardGeo, shardMat, SHARDS);
  shards.visible = false;
  const shardData = [];
  const palette = [C.mid, C.lit, C.gold, C.cyan, C.deep];
  for (let i = 0; i < SHARDS; i++) {
    shards.setColorAt(i, palette[i % palette.length]);
    shardData.push({ anchor: v(), dir: v(), r: 0, spin: v(), s: 0, wob: Math.random() * 6.28 });
  }
  rig.add(shards);

  // ---------- Dust: small motes drifting around the crane ----------
  // Each mote follows its own slow tilted orbit plus a few layered sine
  // wobbles. Position is a function of time, not integrated, so the swarm
  // never drifts into clumps. The pointer and the burst only add an offset
  // that springs back.
  const DUST = reduceMotion ? 0 : (small ? 70 : 150);
  const dustPos = new Float32Array(DUST * 3);
  const dustCol = new Float32Array(DUST * 3);
  const motes = [];
  for (let i = 0; i < DUST; i++) {
    const axis = randomInShell(1, 1).normalize();
    axis.y = Math.abs(axis.y) + 1.2; axis.normalize();       // mostly horizontal orbits
    const start = randomInShell(1, 1).normalize();
    start.addScaledVector(axis, -start.dot(axis)).normalize(); // in the orbit plane
    motes.push({
      axis, start,
      r: 1.15 + Math.random() * 0.8,
      w: (0.05 + Math.random() * 0.09) * (Math.random() < 0.5 ? -1 : 1),
      ph: Array.from({ length: 6 }, () => Math.random() * Math.PI * 2),
      fq: Array.from({ length: 3 }, () => 0.2 + Math.random() * 0.5),
      off: new Vector3(), vel: new Vector3(),
    });
    palette[i % palette.length].toArray(dustCol, i * 3);
  }
  const dustGeo = new BufferGeometry();
  dustGeo.setAttribute('position', new BufferAttribute(dustPos, 3));
  dustGeo.setAttribute('color', new BufferAttribute(dustCol, 3));
  const dotTex = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(0.45, 'rgba(255,255,255,0.9)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
    return new CanvasTexture(c);
  })();
  const dust = new Points(dustGeo, new PointsMaterial({
    size: small ? 0.075 : 0.065, map: dotTex, vertexColors: true, transparent: true, opacity: 0,
    depthWrite: false, sizeAttenuation: true, toneMapped: false,
  }));
  scene.add(dust);

  // ---------- Interaction ----------
  const pointer = { nx: 0, ny: 0, x: -1e4, y: -1e4, inside: false };
  const look = { yaw: 0, pitch: 0, w: 0 };
  const tilt = { x: 0, y: 0 };
  const ray = new Raycaster();
  const ndc = new Vector2();
  const pointerWorld = v(1e3, 1e3, 0);
  let hovering = false;

  function updatePointer(e) {
    pointer.nx = e.clientX / innerWidth * 2 - 1;
    pointer.ny = e.clientY / innerHeight * 2 - 1;
    pointer.x = e.clientX; pointer.y = e.clientY;
    const r = canvas.getBoundingClientRect();
    ndc.set((e.clientX - r.left) / r.width * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    pointer.inside = Math.abs(ndc.x) <= 1 && Math.abs(ndc.y) <= 1;
    ray.setFromCamera(ndc, camera);
    // pointer on the z=0 plane, for dust repulsion
    const t = -ray.ray.origin.z / ray.ray.direction.z;
    pointerWorld.copy(ray.ray.direction).multiplyScalar(t).add(ray.ray.origin);
  }
  function hitCrane() {
    if (!pointer.inside) return false;
    return ray.intersectObject(crane, false).length > 0;
  }

  // ---------- Timeline ----------
  const clock = new Clock();
  let time = 0;
  const FOLD_END = reduceMotion ? 0 : 2.7;
  let burstAt = -1;
  let frozen = false;
  const BURST = 2.8;

  const tmp = v(), tmp2 = v(), q = new Quaternion(), qLook = new Quaternion();
  const AX_Y = v(0, 1, 0), AX_Z = v(0, 0, 1);
  const out = [v(), v(), v()];
  const dummy = new Object3D();

  function ease(t) { t = MathUtils.clamp(t, 0, 1); return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }
  function easeOut(t) { t = MathUtils.clamp(t, 0, 1); return 1 - Math.pow(1 - t, 3); }
  function easeBack(t) { t = MathUtils.clamp(t, 0, 1); const c = 1.4; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); }
  // How far each part still is from its rest pose: 1 = bird base, 0 = crane.
  const left = (k, fn = ease) => reduceMotion ? 0 : 1 - fn((time - STEPS[k][0]) / STEPS[k][1]);
  function turnZ(p, P, a) {
    if (!a) return;
    const c = Math.cos(a), sn = Math.sin(a), dx = p.x - P.x, dy = p.y - P.y;
    p.x = P.x + dx * c - dy * sn;
    p.y = P.y + dx * sn + dy * c;
  }

  function burstEnvelope(t) {
    // 0 → 1 fast, hold while circling, 1 → 0 as it refolds
    if (t < 0) return 0;
    if (t < 0.45) return easeOut(t / 0.45);
    if (t < 1.7) return 1;
    return 1 - ease((t - 1.7) / (BURST - 1.7));
  }

  function startBurst() {
    if (reduceMotion || time < FOLD_END || burstAt >= 0) return;
    burstAt = time;
    for (let i = 0; i < SHARDS; i++) {
      const f = faces[(Math.random() * F) | 0];
      const a = Math.random(), b = Math.random() * (1 - a);
      const d = shardData[i];
      d.anchor.copy(f.p[0]).multiplyScalar(a).addScaledVector(f.p[1], b).addScaledVector(f.p[2], 1 - a - b);
      d.dir.copy(randomInShell(0.6, 1));
      d.r = 0.5 + Math.random() * 1.1;
      d.spin.set(Math.random() * 12 - 6, Math.random() * 12 - 6, Math.random() * 12 - 6);
      d.s = 0.6 + Math.random() * 1.4;
    }
  }

  function frame() {
    const dt = frozen ? 0 : Math.min(clock.getDelta(), 0.05);
    time += dt;
    const k = 1 - Math.pow(0.001, dt); // frame-rate independent smoothing

    // Pointer: the whole crane tilts a little; the neck turns toward the
    // cursor, more strongly the closer the cursor is.
    tilt.x += ((pointer.ny * 0.14) - tilt.x) * k;
    tilt.y += ((pointer.nx * 0.32) - tilt.y) * k;
    rig.rotation.set(tilt.x, tilt.y - (reduceMotion ? 0 : 0.7 * (1 - ease(time / 2.6))), 0);
    const r = canvas.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const dist = Math.hypot(pointer.x - cx, pointer.y - cy) / (r.width * 0.6);
    const wantW = MathUtils.clamp(1.4 - dist, 0, 1);
    look.w += (wantW - look.w) * k;
    look.yaw += (MathUtils.clamp((pointer.x - cx) / r.width, -0.6, 0.6) * 0.9 - look.yaw) * k;
    look.pitch += (MathUtils.clamp(-(pointer.y - cy) / r.height, -0.6, 0.6) * 0.7 - look.pitch) * k;
    scene.environmentRotation.set(0, pointer.nx * 1.4 + time * 0.12, 0);

    const live = reduceMotion ? 0 : MathUtils.clamp((time - FOLD_END + 0.4) / 0.8, 0, 1);
    const flap = live * (Math.sin(time * 2.2) * 0.16 + Math.sin(time * 4.4 + 1) * 0.03);
    rig.position.y = live * Math.sin(time * 1.3) * 0.06;

    qLook.setFromAxisAngle(AX_Y, -look.yaw * look.w * 0.6)
      .multiply(q.setFromAxisAngle(AX_Z, look.pitch * look.w * 0.5));

    const bt = burstAt >= 0 ? time - burstAt : -1;
    if (bt > BURST) burstAt = -1;
    const e = burstAt >= 0 ? burstEnvelope(bt) : 0;
    const orbit = burstAt >= 0 ? ease(bt / BURST) * Math.PI * 2 : 0;
    const intro = reduceMotion ? 1 : easeOut(time / 0.6);
    const aTail = TAIL_OPEN * left('tail'), aNeck = NECK_OPEN * left('neck');
    const aHead = HEAD_OPEN * left('head'), aWing = flap + WING_OPEN * left('wing', easeBack);

    for (let i = 0; i < F; i++) {
      const f = faces[i];
      for (let j = 0; j < 3; j++) {
        const p = out[j].copy(f.p[j]);
        if (f.part === 'wing') {
          // Rotate about the hinge line (along x through H), each wing upward.
          const s = Math.sign(p.z - H.z) || 1, dz = (p.z - H.z) * s, dy = p.y - H.y;
          const cf = Math.cos(aWing), sf = Math.sin(aWing);
          p.y = H.y + dy * cf + dz * sf;
          p.z = H.z + s * (dz * cf - dy * sf);
        } else if (f.part === 'tail') {
          turnZ(p, T, aTail);
        } else if (f.part === 'neck' || f.part === 'head') {
          if (f.part === 'head') turnZ(p, D, aHead);
          turnZ(p, A, aNeck);
          p.sub(A).applyQuaternion(qLook).add(A);
        }
        p.multiplyScalar(0.7 + 0.3 * intro);
      }
      // Burst: each facet flies out, spins on its own axis, and the whole
      // swarm circles once around the vertical before folding back.
      if (e > 0) {
        tmp.copy(out[0]).add(out[1]).add(out[2]).divideScalar(3);
        q.setFromAxisAngle(f.axis, f.spin * e * 0.25);
        tmp2.copy(tmp).addScaledVector(f.dir, e * 1.1).applyAxisAngle(AX_Y, orbit);
        for (let j = 0; j < 3; j++) out[j].sub(tmp).applyQuaternion(q).add(tmp2);
      }
      for (let j = 0; j < 3; j++) out[j].toArray(posArr, i * 9 + j * 3);
    }
    geo.attributes.position.needsUpdate = true;
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    updateCreases();

    // Shards
    if (e > 0) {
      shards.visible = true;
      for (let i = 0; i < SHARDS; i++) {
        const d = shardData[i];
        dummy.position.copy(d.anchor).applyQuaternion(baseQ)
          .addScaledVector(d.dir, d.r * e)
          .add(tmp.set(Math.sin(time * 3 + d.wob), Math.cos(time * 2.3 + d.wob), Math.sin(time * 2.7 + d.wob * 2)).multiplyScalar(0.08 * e))
          .applyAxisAngle(AX_Y, orbit * (0.8 + (i % 5) * 0.1));
        dummy.rotation.set(d.spin.x * bt, d.spin.y * bt, d.spin.z * bt);
        dummy.scale.setScalar(d.s * Math.pow(e, 0.6));
        dummy.updateMatrix();
        shards.setMatrixAt(i, dummy.matrix);
      }
      shards.instanceMatrix.needsUpdate = true;
    } else {
      shards.visible = false;
    }

    // Shadow follows the float; it fades while the crane is apart.
    const sh = (1 - rig.position.y * 3) * (1 - e * 0.7) * MathUtils.clamp((time - 1.2) / 1.2, 0, 1);
    shadow.material.opacity = 0.22 * sh;
    shadow.scale.set(1 - rig.position.y * 1.5, 1, 1);

    // Dust
    if (DUST) {
      dust.material.opacity = 0.95 * MathUtils.clamp((time - FOLD_END + 0.6) / 1.5, 0, 1);
      const arr = dustGeo.attributes.position.array;
      for (let i = 0; i < DUST; i++) {
        const m = motes[i];
        const ph = m.ph, fq = m.fq;
        tmp.copy(m.start).applyAxisAngle(m.axis, ph[0] + time * m.w).multiplyScalar(m.r);
        tmp.y *= 0.8;
        tmp.x += 0.12 * Math.sin(time * fq[0] + ph[1]);
        tmp.y += 0.1 * Math.sin(time * fq[1] + ph[2]);
        tmp.z += 0.12 * Math.sin(time * fq[2] + ph[3]);
        // Offset from the pointer and the burst: a damped spring back to 0.
        const pd = tmp.distanceTo(pointerWorld);
        if (pd < 0.6) m.vel.addScaledVector(tmp2.copy(tmp).sub(pointerWorld).normalize(), (0.6 - pd) * 6 * dt);
        if (e > 0 && bt < 0.4) m.vel.addScaledVector(tmp2.copy(tmp).normalize(), 2.2 * dt);
        m.vel.addScaledVector(m.off, -6 * dt).multiplyScalar(Math.exp(-3 * dt));
        m.off.addScaledVector(m.vel, dt);
        tmp.add(m.off).toArray(arr, i * 3);
      }
      dustGeo.attributes.position.needsUpdate = true;
    }

    renderer.render(scene, camera);
  }

  // ---------- Loop, sizing, visibility ----------
  let running = false, visible = true, raf = 0;
  function loop() {
    frame();
    raf = running ? requestAnimationFrame(loop) : 0;
  }
  function setRunning(on) {
    on = on && visible && !document.hidden && !reduceMotion;
    if (on === running) return;
    running = on;
    if (on) { clock.getDelta(); raf = requestAnimationFrame(loop); }
    else cancelAnimationFrame(raf);
  }
  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    creaseMat.resolution.set(w, h);
    if (!running) frame();
  }

  fig.classList.add('is-3d');
  if (location.search.includes('crane-debug')) window.__crane = { creases, edges, crane, camera, mat, scene, renderer, dust, C, faces, geo, seek(t) { frozen = true; time = t; frame(); }, play() { frozen = false; }, burst() { startBurst(); } };
  new ResizeObserver(resize).observe(canvas);
  resize();
  if (reduceMotion) { time = 10; frame(); }

  new IntersectionObserver(([en]) => { visible = en.isIntersecting; setRunning(true); }).observe(stage);
  document.addEventListener('visibilitychange', () => setRunning(true));
  setRunning(true);

  addEventListener('pointermove', (e) => {
    updatePointer(e);
    const h = hitCrane();
    if (h !== hovering) {
      hovering = h;
      document.documentElement.classList.toggle('crane-hover', h);
    }
    if (reduceMotion) frame();
  }, { passive: true });
  addEventListener('click', (e) => {
    updatePointer(e);
    if (hitCrane()) startBurst();
  });

  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    setRunning(false);
    running = false;
    fig.classList.remove('is-3d');
    stage.remove();
  });
}

function randomInShell(r0, r1) {
  const u = Math.random() * 2 - 1, th = Math.random() * Math.PI * 2;
  const s = Math.sqrt(1 - u * u);
  const r = r0 + (r1 - r0) * Math.cbrt(Math.random());
  return new Vector3(s * Math.cos(th) * r, u * r * 0.75, s * Math.sin(th) * r * 0.6);
}
