// Hero crane: a low-poly paper crane rendered with raw WebGL.
// The only colour on the page. Facets are flat-shaded from a single light
// that follows the pointer, so the creases are drawn by light, not lines.
// Falls back to the static crane-mark image when WebGL is unavailable.
(function () {
  var fig = document.querySelector('.hero-mark');
  if (!fig) return;
  var canvas = document.createElement('canvas');
  var gl = canvas.getContext('webgl', { antialias: true, alpha: true, premultipliedAlpha: true });
  if (!gl) return;

  var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---------- Geometry ----------
  // Crane faces -x, wings spread along ±z, y is up.
  function v(x, y, z) { return [x, y, z]; }
  function mid(a, b, dz) { return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2 + dz]; }
  function lerp(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }

  var A = v(-0.42, -0.22, 0);   // neck root
  var Bk = v(0.42, -0.22, 0);   // tail root
  var Top = v(0, 0.12, 0);      // ridge between the wings
  var Bot = v(0, -0.48, 0);     // keel
  var NB = v(-0.16, -0.02, 0);  // front wing root
  var TB = v(0.16, -0.02, 0);   // back wing root
  var N = v(-0.8, 0.8, 0);      // top of the neck
  var H = v(-1.04, 0.6, 0);     // beak
  var T = v(0.88, 1.08, 0);     // tail tip
  var N2 = lerp(A, N, 0.86);

  var faces = [];
  [1, -1].forEach(function (s) {
    var S = v(0, -0.17, 0.18 * s);
    // Body
    faces.push([A, Top, S], [Top, Bk, S], [Bk, Bot, S], [Bot, A, S]);
    // Neck, tail and head: thin folded spikes with a ridge
    var nm = mid(A, NB, 0.1 * s);
    faces.push([A, nm, N], [nm, NB, N]);
    var tm = mid(TB, Bk, 0.1 * s);
    faces.push([Bk, tm, T], [tm, TB, T]);
    var hm = mid(N, N2, 0.03 * s);
    faces.push([N, hm, H], [hm, N2, H]);
    // Wing: two facets split by the crease from the ridge to the tip,
    // plus a lower flap so the wing reads as folded paper.
    var W = v(0.2, 0.3, 1.22 * s);
    var Wf = v(-0.5, -0.2, 0.78 * s);
    faces.push([NB, Top, W], [Top, TB, W], [NB, W, Wf]);
  });

  // Centre and fit into a unit sphere.
  var min = [1e9, 1e9, 1e9], max = [-1e9, -1e9, -1e9];
  faces.forEach(function (f) { f.forEach(function (p) {
    for (var i = 0; i < 3; i++) { min[i] = Math.min(min[i], p[i]); max[i] = Math.max(max[i], p[i]); }
  }); });
  var c = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
  var r = 0;
  faces.forEach(function (f) { f.forEach(function (p) {
    r = Math.max(r, Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]));
  }); });

  // Each facet is shrunk slightly toward its centroid, so a hairline of the
  // page's paper shows through every crease, as in the crane mark.
  var INSET = 0.018;
  var pos = [], nor = [], seed = [];
  faces.forEach(function (f, fi) {
    var p = f.map(function (q) { return [(q[0] - c[0]) / r, (q[1] - c[1]) / r, (q[2] - c[2]) / r]; });
    var e1 = [p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]];
    var e2 = [p[2][0] - p[0][0], p[2][1] - p[0][1], p[2][2] - p[0][2]];
    var n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    var nl = Math.hypot(n[0], n[1], n[2]) || 1;
    var g = [(p[0][0] + p[1][0] + p[2][0]) / 3, (p[0][1] + p[1][1] + p[2][1]) / 3, (p[0][2] + p[1][2] + p[2][2]) / 3];
    var sd = ((fi * 0.618034) % 1);
    p.forEach(function (q) {
      var d = Math.hypot(q[0] - g[0], q[1] - g[1], q[2] - g[2]) || 1;
      var t = Math.min(INSET / d, 0.4);
      pos.push(q[0] + (g[0] - q[0]) * t, q[1] + (g[1] - q[1]) * t, q[2] + (g[2] - q[2]) * t);
      nor.push(n[0] / nl, n[1] / nl, n[2] / nl);
      seed.push(sd);
    });
  });
  var vertexCount = pos.length / 3;

  // ---------- Shaders ----------
  var vs = [
    'attribute vec3 aPos; attribute vec3 aNor; attribute float aSeed;',
    'uniform mat4 uModel; uniform mat4 uProj;',
    'varying vec3 vN; varying vec3 vP; varying float vSeed;',
    'void main() {',
    '  vec4 wp = uModel * vec4(aPos, 1.0);',
    '  vP = wp.xyz; vN = mat3(uModel) * aNor; vSeed = aSeed;',
    '  gl_Position = uProj * wp;',
    '}'
  ].join('\n');
  var fs = [
    'precision mediump float;',
    'varying vec3 vN; varying vec3 vP; varying float vSeed;',
    'uniform vec3 uLight; uniform vec3 uDeep; uniform vec3 uMid; uniform vec3 uLit; uniform vec3 uGold;',
    'uniform float uAlpha;',
    'void main() {',
    '  vec3 n = normalize(vN); if (!gl_FrontFacing) n = -n;',
    '  vec3 V = normalize(-vP);',
    '  vec3 L = normalize(uLight);',
    '  float d = max(dot(n, L), 0.0) * 0.9 + 0.06;',
    '  d = clamp(d + (vSeed - 0.5) * 0.18, 0.0, 1.0);',
    '  vec3 col = d < 0.45 ? mix(uDeep, uMid, d / 0.45)',
    '    : d < 0.8 ? mix(uMid, uLit, (d - 0.45) / 0.35) : mix(uLit, uGold, (d - 0.8) / 0.2 * 0.6);',
    '  float spec = pow(max(dot(n, normalize(L + V)), 0.0), 28.0);',
    '  float rim = pow(1.0 - abs(dot(n, V)), 3.0);',
    '  col = mix(col, uGold, clamp(spec * 0.55 + rim * 0.25, 0.0, 1.0));',
    '  gl_FragColor = vec4(col * uAlpha, uAlpha);',
    '}'
  ].join('\n');

  function shader(type, src) {
    var s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  }
  var prog = gl.createProgram();
  try {
    gl.attachShader(prog, shader(gl.VERTEX_SHADER, vs));
    gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
  } catch (e) { console.warn('[crane]', e); return; }
  gl.useProgram(prog);

  function buffer(data, name, size) {
    var b = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
    var loc = gl.getAttribLocation(prog, name);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
  }
  buffer(pos, 'aPos', 3);
  buffer(nor, 'aNor', 3);
  buffer(seed, 'aSeed', 1);

  var u = {};
  ['uModel', 'uProj', 'uLight', 'uDeep', 'uMid', 'uLit', 'uGold', 'uAlpha'].forEach(function (k) {
    u[k] = gl.getUniformLocation(prog, k);
  });

  // Colours come from CSS tokens (--crane-*) so they stay in style.css.
  var css = getComputedStyle(document.documentElement);
  function token(name) {
    var h = css.getPropertyValue(name).trim().replace('#', '');
    if (h.length === 3) h = h.replace(/./g, '$&$&');
    var n = parseInt(h, 16);
    return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255];
  }
  gl.uniform3fv(u.uDeep, token('--crane-deep'));
  gl.uniform3fv(u.uMid, token('--crane-mid'));
  gl.uniform3fv(u.uLit, token('--crane-lit'));
  gl.uniform3fv(u.uGold, token('--crane-gold'));

  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.clearColor(0, 0, 0, 0);

  // ---------- Math ----------
  function mul(a, b) {
    var o = new Float32Array(16);
    for (var i = 0; i < 4; i++) for (var j = 0; j < 4; j++) {
      o[j * 4 + i] = a[i] * b[j * 4] + a[4 + i] * b[j * 4 + 1] + a[8 + i] * b[j * 4 + 2] + a[12 + i] * b[j * 4 + 3];
    }
    return o;
  }
  function rotX(t) { var c = Math.cos(t), s = Math.sin(t); return new Float32Array([1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]); }
  function rotY(t) { var c = Math.cos(t), s = Math.sin(t); return new Float32Array([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]); }
  function rotZ(t) { var c = Math.cos(t), s = Math.sin(t); return new Float32Array([c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]); }
  function translate(x, y, z) { return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]); }
  function perspective(fov, aspect, near, far) {
    var f = 1 / Math.tan(fov / 2), nf = 1 / (near - far);
    return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0]);
  }

  // ---------- Render ----------
  var BASE_YAW = -0.78, BASE_PITCH = 0.5, BASE_ROLL = 0.06;
  var state = { yaw: reduceMotion ? 0 : -0.9, pitch: 0, lx: -0.2, ly: 0.2, alpha: reduceMotion ? 1 : 0 };
  var target = { yaw: 0, pitch: 0, lx: -0.9, ly: 0.9, alpha: 1 };
  var raf = 0;

  function resize() {
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var w = canvas.clientWidth, h = canvas.clientHeight;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniformMatrix4fv(u.uProj, false, perspective(0.5, w / h || 1, 0.1, 20));
  }

  function draw() {
    var model = mul(translate(0, 0, -3.7),
      mul(rotX(BASE_PITCH + state.pitch), mul(rotY(BASE_YAW + state.yaw), rotZ(BASE_ROLL))));
    gl.uniformMatrix4fv(u.uModel, false, model);
    gl.uniform3f(u.uLight, state.lx, state.ly, 1.0);
    gl.uniform1f(u.uAlpha, state.alpha);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLES, 0, vertexCount);
  }

  // Render on demand: ease toward the target, stop once settled.
  function tick() {
    var k = 0.08, moving = false;
    for (var key in target) {
      var dv = target[key] - state[key];
      if (Math.abs(dv) > 0.0005) { state[key] += dv * k; moving = true; } else state[key] = target[key];
    }
    draw();
    raf = moving ? requestAnimationFrame(tick) : 0;
  }
  function kick() { if (!raf) raf = requestAnimationFrame(tick); }

  canvas.className = 'crane-gl';
  fig.insertBefore(canvas, fig.firstChild);
  fig.classList.add('is-3d');
  resize();
  draw();
  if (!reduceMotion) kick();

  if ('ResizeObserver' in window) new ResizeObserver(function () { resize(); draw(); }).observe(canvas);

  if (!reduceMotion) {
    // The pointer anywhere on the page moves the light and tilts the crane a few degrees.
    window.addEventListener('pointermove', function (e) {
      var nx = e.clientX / window.innerWidth * 2 - 1;
      var ny = e.clientY / window.innerHeight * 2 - 1;
      target.yaw = nx * 0.28;
      target.pitch = ny * 0.12;
      target.lx = -0.9 + nx * 1.6;
      target.ly = 0.9 - ny * 1.4;
      kick();
    }, { passive: true });
  }

  canvas.addEventListener('webglcontextlost', function (e) {
    e.preventDefault();
    cancelAnimationFrame(raf); raf = 0;
    fig.classList.remove('is-3d');
    canvas.remove();
  });
})();
