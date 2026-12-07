// Hero crane for the Paper Crane Dev studio home.
// Bundled by scripts/build-crane.mjs into studio/crane.js.
//
// A low-poly origami crane made of dark iridescent metal on a paper page.
// It folds itself out of a flat square, then hovers and flaps; it turns its
// head toward the pointer; a click shatters it into shards that circle once
// and fold back together. All colours come from the --crane-* CSS tokens.
import {
  WebGLRenderer, Scene, PerspectiveCamera, Group, Mesh, BufferGeometry, BufferAttribute,
  MeshPhysicalMaterial, MeshBasicMaterial, PlaneGeometry, PMREMGenerator,
  Color, Vector3, Vector2, Quaternion, Euler, Raycaster, DirectionalLight, AmbientLight,
  InstancedMesh, Object3D, Points, PointsMaterial, CanvasTexture, DoubleSide,
  ACESFilmicToneMapping, SRGBColorSpace, Clock, MathUtils, EquirectangularReflectionMapping
} from 'three';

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
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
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
  // The crane is dark mirror-like metal; what you see on each facet is this
  // environment reflected, plus thin-film iridescence. Hue sweeps around the
  // horizon, so every facet catches a different colour as the crane turns.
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
  // Proportions follow a real folded crane: a full diamond body, wings as
  // broad triangles hinged along the whole top of the body and curving
  // gently down, neck and tail as V-shaped flaps with blunt tips, and a
  // reverse-folded head. Crane faces -x, wings spread along ±z, y is up.
  const v = (x, y, z) => new Vector3(x, y, z);
  const lerp = (a, b, t) => a.clone().lerp(b, t);
  const Fb = v(-0.5, -0.24, 0);   // front point of the body (neck root)
  const Bb = v(0.5, -0.24, 0);    // back point of the body (tail root)
  const RF = v(-0.36, 0.0, 0);    // front end of the wing hinge
  const RB = v(0.36, 0.0, 0);     // back end of the wing hinge
  const K = v(0, -0.56, 0);       // keel
  // neck: from the front body point up and forward
  const NP = lerp(Fb, RF, 0.62);
  const Nt0 = v(-0.92, 0.6, 0), Nt1 = v(-0.86, 0.66, 0);   // blunt top of the neck
  const Hp = lerp(lerp(Fb, Nt0, 0.86), lerp(NP, Nt1, 0.86), 0.5); // head pivot
  const H = v(-1.1, 0.5, 0);      // beak
  // tail: from the back body point up and back
  const TP = lerp(Bb, RB, 0.62);
  const Tt0 = v(0.86, 0.74, 0), Tt1 = v(0.8, 0.8, 0);
  const A = Fb.clone();           // pivot for the neck's look-at
  const N = Hp.clone();           // pivot for the head's nod

  const faces = []; // { p: [Vector3 x3], part, side, inset }
  let panel = 0;
  const add = (part, side, a, b, c, inset = 0.016, pid = panel++) =>
    faces.push({ p: [a.clone(), b.clone(), c.clone()], part, side, inset, panel: pid });
  for (const s of [1, -1]) {
    const S = v(0, -0.2, 0.3 * s);        // side of the body
    add('body', s, Fb, RF, S); add('body', s, RF, RB, S); add('body', s, RB, Bb, S);
    add('body', s, Bb, K, S); add('body', s, K, Fb, S);

    // Neck: two faces per side meeting on a ridge that stands off the
    // centre plane, so it reads as a folded flap, not a blade.
    const nr = lerp(Fb, NP, 0.5).add(v(0, 0, 0.12 * s));
    const nrTop = lerp(Nt0, Nt1, 0.5).add(v(0, 0, 0.035 * s));
    const n0 = lerp(Fb, Nt0, 0.86), n1 = lerp(NP, Nt1, 0.86), nr1 = lerp(nr, nrTop, 0.86);
    { const a = panel++, b = panel++;
      add('neck', s, Fb, nr, n0, 0.012, a); add('neck', s, nr, nr1, n0, 0.012, a);
      add('neck', s, nr, NP, n1, 0.012, b); add('neck', s, nr, n1, nr1, 0.012, b); }
    // Head: reverse fold at the top of the neck, ending in the beak.
    const hr = lerp(n0, n1, 0.5).add(v(0, 0.02, 0.05 * s));
    add('head', s, n0, hr, H, 0.008); add('head', s, hr, n1, H, 0.008);
    add('head', s, n0, Nt0, hr, 0.008); add('head', s, hr, Nt0, Nt1, 0.008);

    // Tail
    const tr = lerp(Bb, TP, 0.5).add(v(0, 0, 0.12 * s));
    const trTop = lerp(Tt0, Tt1, 0.5).add(v(0, 0, 0.035 * s));
    { const a = panel++, b = panel++;
      add('tail', s, Bb, Tt0, tr, 0.012, a); add('tail', s, tr, Tt0, trTop, 0.012, a);
      add('tail', s, tr, Tt1, TP, 0.012, b); add('tail', s, tr, trTop, Tt1, 0.012, b); }
    add('tail', s, Tt0, Tt1, trTop, 0.006);

    // Wing: a broad triangle on the full hinge RF-RB, with a centre
    // crease, split into spans that bend down and lift at the tip so the
    // light rolls across it.
    const W = v(0.08, 0.32, 1.12 * s);
    const hingeMid = lerp(RF, RB, 0.5).add(v(0, 0.05, 0));
    const SPANS = 4;
    const at = (edge, u) => {
      const p = edge === 'f' ? lerp(RF, W, u) : edge === 'b' ? lerp(RB, W, u) : lerp(hingeMid, W, u);
      p.y += -0.09 * Math.sin(Math.PI * u * 0.9) + (edge === 'c' ? 0.05 * (1 - u) : 0);
      return p;
    };
    // Front and back half of the wing are one panel each; only the hinge
    // and the centre crease show a gap.
    const front = panel++, back = panel++;
    for (let i = 0; i < SPANS; i++) {
      const u0 = i / SPANS, u1 = (i + 1) / SPANS;
      const f0 = at('f', u0), f1 = at('f', u1), c0 = at('c', u0), c1 = at('c', u1), b0 = at('b', u0), b1 = at('b', u1);
      add('wing', s, f0, f1, c0, 0, front); add('wing', s, c0, f1, c1, 0, front);
      add('wing', s, c0, c1, b0, 0, back); add('wing', s, b0, c1, b1, 0, back);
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
    A.sub(c).divideScalar(r); N.sub(c).divideScalar(r);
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
  const BASE = new Euler(0.7, -0.95, 0.1, 'XYZ');
  const baseQ = new Quaternion().setFromEuler(BASE);
  const invBaseQ = baseQ.clone().invert();

  // ---------- Flat sheet: a square creased into a fan of N triangles ----------
  // Every facet of the crane starts as one wedge of this square, so the
  // opening reads as one sheet folding into a crane.
  {
    const SIDE = 1.5;
    const counts = [Math.ceil(F / 4), Math.floor(F / 4), Math.ceil(F / 4), F - 2 * Math.ceil(F / 4) - Math.floor(F / 4)];
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    const ring = [];
    for (let k = 0; k < 4; k++) {
      const [x0, y0] = corners[k], [x1, y1] = corners[(k + 1) % 4];
      for (let j = 0; j < counts[k]; j++) {
        const t = j / counts[k];
        ring.push(v((x0 + (x1 - x0) * t) * SIDE / 2, (y0 + (y1 - y0) * t) * SIDE / 2, 0));
      }
    }
    // Sheet in world space faces the camera; store it in crane-local space.
    const toLocal = (p) => p.clone().applyQuaternion(invBaseQ);
    const wedges = ring.map((p, i) => {
      const q = ring[(i + 1) % ring.length];
      const ang = Math.atan2((p.y + q.y) / 2, (p.x + q.x) / 2);
      return { pts: [v(0, 0, 0), p, q], ang };
    }).sort((a, b) => a.ang - b.ang);
    // Match facets to wedges by angle on the screen, so neighbours stay neighbours.
    const order = faces.map((f, i) => {
      const s = f.c.clone().applyQuaternion(baseQ);
      return { i, ang: Math.atan2(s.y, s.x) };
    }).sort((a, b) => a.ang - b.ang);
    order.forEach((o, k) => {
      const f = faces[o.i];
      const w = wedges[k];
      // The crane vertex nearest the crane's centre lands on the sheet's centre.
      let ci = 0;
      f.p.forEach((p, j) => { if (p.length() < f.p[ci].length()) ci = j; });
      const others = [0, 1, 2].filter(j => j !== ci);
      f.sheet = [];
      f.sheet[ci] = toLocal(w.pts[0]);
      f.sheet[others[0]] = toLocal(w.pts[1]);
      f.sheet[others[1]] = toLocal(w.pts[2]);
      f.delay = 0.55 + (f.c.length()) * 0.55 + k * 0.012;
    });
  }

  // Per-facet tint: dark ink pulled toward one palette colour, so the
  // facets read as different pieces of coloured metal.
  const tints = [C.deep, C.mid, C.lit, C.cyan, C.gold, C.mid, C.deep];
  const colors = new Float32Array(F * 9);
  faces.forEach((f, i) => {
    const col = C.ink.clone().lerp(tints[f.panel % tints.length], 0.5).lerp(new Color(1, 1, 1), 0.72);
    for (let j = 0; j < 3; j++) col.toArray(colors, i * 9 + j * 3);
  });

  const geo = new BufferGeometry();
  const posArr = new Float32Array(F * 9);
  geo.setAttribute('position', new BufferAttribute(posArr, 3));
  geo.setAttribute('color', new BufferAttribute(colors, 3));

  const mat = new MeshPhysicalMaterial({
    color: 0xffffff,
    vertexColors: true,
    metalness: 1,
    roughness: 0.1,
    iridescence: 0.35,
    iridescenceIOR: 1.5,
    iridescenceThicknessRange: [300, 650],
    clearcoat: 1,
    clearcoatRoughness: 0.04,
    envMapIntensity: 2.2,
    flatShading: true,
    side: DoubleSide,
  });
  const crane = new Mesh(geo, mat);
  const rig = new Group();      // pointer tilt + float
  rig.add(crane);
  crane.quaternion.copy(baseQ);
  scene.add(rig);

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
    color: 0xffffff, metalness: 1, roughness: 0.12, iridescence: 0.5, iridescenceIOR: 1.7,
    iridescenceThicknessRange: [180, 820], envMapIntensity: 1.8, side: DoubleSide, flatShading: true,
  });
  const shards = new InstancedMesh(shardGeo, shardMat, SHARDS);
  shards.visible = false;
  const shardData = [];
  const palette = [C.mid, C.lit, C.gold, C.cyan, C.deep];
  for (let i = 0; i < SHARDS; i++) {
    shards.setColorAt(i, new Color(1, 1, 1).lerp(palette[i % palette.length], 0.45));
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
  const FOLD_END = reduceMotion ? 0 : 2.9;
  let burstAt = -1;
  let frozen = false;
  const BURST = 2.8;

  const tmp = v(), tmp2 = v(), q = new Quaternion(), qLook = new Quaternion(), qHead = new Quaternion();
  const AX_Y = v(0, 1, 0), AX_Z = v(0, 0, 1);
  const out = [v(), v(), v()];
  const dummy = new Object3D();

  function ease(t) { t = MathUtils.clamp(t, 0, 1); return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }
  function easeOut(t) { t = MathUtils.clamp(t, 0, 1); return 1 - Math.pow(1 - t, 3); }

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
    rig.rotation.set(tilt.x, tilt.y, 0);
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
    qHead.setFromAxisAngle(AX_Z, look.pitch * look.w * 0.35 - live * Math.sin(time * 2.2 + 0.6) * 0.04);

    const bt = burstAt >= 0 ? time - burstAt : -1;
    if (bt > BURST) burstAt = -1;
    const e = burstAt >= 0 ? burstEnvelope(bt) : 0;
    const orbit = burstAt >= 0 ? ease(bt / BURST) * Math.PI * 2 : 0;
    const intro = reduceMotion ? 1 : easeOut(time / 0.5);

    for (let i = 0; i < F; i++) {
      const f = faces[i];
      for (let j = 0; j < 3; j++) {
        const p = out[j].copy(f.p[j]);
        if (f.part === 'wing') {
          const az = Math.abs(p.z);
          p.y += az * Math.sin(flap);
          p.z *= Math.cos(flap);
        }
        if (f.part === 'neck' || f.part === 'head') {
          p.sub(A).applyQuaternion(qLook).add(A);
          if (f.part === 'head') {
            tmp.copy(N).sub(A).applyQuaternion(qLook).add(A);
            p.sub(tmp).applyQuaternion(qHead).add(tmp);
          }
        }
      }
      // Burst: each facet flies out, spins on its own axis, and the whole
      // swarm circles once around the vertical before folding back.
      if (e > 0) {
        tmp.copy(out[0]).add(out[1]).add(out[2]).divideScalar(3);
        q.setFromAxisAngle(f.axis, f.spin * e * 0.25);
        tmp2.copy(tmp).addScaledVector(f.dir, e * 1.1).applyAxisAngle(AX_Y, orbit);
        for (let j = 0; j < 3; j++) out[j].sub(tmp).applyQuaternion(q).add(tmp2);
      }
      // Fold: lerp from the flat sheet with a small arc toward the camera.
      if (!reduceMotion && time < FOLD_END + 0.1) {
        const t = ease((time - f.delay) / 1.15);
        for (let j = 0; j < 3; j++) {
          const s = f.sheet[j];
          const lift = Math.sin(Math.PI * t) * s.distanceTo(out[j]) * 0.35;
          out[j].lerp(s, 1 - t);
          tmp.set(0, 0, lift).applyQuaternion(invBaseQ);
          out[j].add(tmp).multiplyScalar(0.6 + 0.4 * intro);
        }
      }
      // Hairline gap at every crease: shrink each facet toward its centroid.
      tmp.copy(out[0]).add(out[1]).add(out[2]).divideScalar(3);
      for (let j = 0; j < 3; j++) {
        const d = out[j].distanceTo(tmp) || 1;
        out[j].lerp(tmp, Math.min(f.inset / d, 0.4));
        out[j].toArray(posArr, i * 9 + j * 3);
      }
    }
    // It starts as plain paper and turns to metal as the last folds land.
    const m = reduceMotion ? 1 : ease((time - 1.3) / 1.4);
    mat.metalness = m;
    mat.roughness = 0.75 - 0.65 * m;
    mat.clearcoat = m;
    mat.iridescence = 0.35 * m;
    mat.emissive.copy(C.paper).multiplyScalar(0.55 * (1 - m));
    geo.attributes.position.needsUpdate = true;
    geo.computeVertexNormals();
    geo.computeBoundingSphere();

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
    if (!running) frame();
  }

  fig.classList.add('is-3d');
  if (location.search.includes('crane-debug')) window.__crane = { crane, camera, mat, scene, renderer, dust, C, faces, geo, seek(t) { frozen = true; time = t; frame(); }, play() { frozen = false; }, burst() { startBurst(); } };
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
