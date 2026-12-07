"""
Paper crane for the studio hero, built in Blender from the proportions of a
traditionally folded crane.

Run headless:
  /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup \
    --python design/crane/build_crane.py -- [--render out.png] [--export crane.glb] [--json crane.json]

Proportions come from the folds, with a square of side 1:
  bird base: wing flap = triangle, base 0.414 (on the body), height 0.5
             leg flap  = same length 0.5, narrowed twice -> neck and tail
So in units of body length (= wing root = 1.0):
  wing length 1.21, neck and tail length ~1.15, head ~0.22 of that.

Axes in Blender: crane faces -X, wings spread along +-Y, Z is up.
(glTF export converts to Y-up: Blender +Y becomes glTF -Z.)
Objects: body, neck, head, tail, wing_L, wing_R.
"""
import bpy, bmesh, math, sys
from mathutils import Vector

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
def arg(name):
    return argv[argv.index(name) + 1] if name in argv else None

THICK = 0.012   # paper thickness, relative to body length 1
BEVEL = 0.004

for o in list(bpy.data.objects):
    bpy.data.objects.remove(o, do_unlink=True)

V = lambda x, y, z: Vector((x, y, z))

def lerp(a, b, t):
    return a + (b - a) * t

def make(name, faces, thick=THICK):
    """faces: list of vertex tuples; shared positions are merged."""
    bm = bmesh.new()
    cache = {}
    def vert(p):
        k = (round(p.x, 5), round(p.y, 5), round(p.z, 5))
        if k not in cache:
            cache[k] = bm.verts.new(p)
        return cache[k]
    for f in faces:
        try:
            bm.faces.new([vert(p) for p in f])
        except ValueError:
            pass
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    if thick:
        m = ob.modifiers.new('paper', 'SOLIDIFY')
        m.thickness = thick
        m.offset = 0
        b = ob.modifiers.new('edge', 'BEVEL')
        b.width = BEVEL
        b.segments = 1
        b.limit_method = 'ANGLE'
    for p in me.polygons:
        p.use_smooth = False
    return ob

# ---------------------------------------------------------------- body
# Wing hinge runs the full length of the body.
RF, RB = V(-0.5, 0, 0), V(0.5, 0, 0)
K = V(0.0, 0, -0.36)                  # keel
SIDE = 0.16                            # half-width of the puffed body
body = []
for s in (1, -1):
    S = V(0, SIDE * s, -0.14)
    body += [(RF, S, RB), (RF, K, S), (S, K, RB)]
make('body', body)

# ---------------------------------------------------------- neck & tail
# Each is a narrow two-layer flap, reverse-folded up out of the body.
# The base of the flap is the reverse-fold line on the body's lower edge;
# a ridge on each layer keeps it from reading as a blade.
def flap(root_a, root_b, tip, ridge):
    mid = lerp(root_a, root_b, 0.5)
    faces = []
    for s in (1, -1):
        r = mid + V(0, ridge * s, 0)
        faces += [(root_a, r, tip), (r, root_b, tip)]
    return faces

def along(a, b, t):
    return a + (b - a) * t

# The flap's base is the whole lower front (back) edge of the body, so it
# starts broad and tapers to its point, as in the mark. A thin stick here
# is what made earlier versions read as a mosquito.
P = {
    'neck_angle': 74, 'neck_len': 1.2, 'head_len': 0.26, 'head_angle': 28, 'fold_t': 0.8,
    'tail_angle': 70, 'tail_len': 1.45,
    'wing_len': 1.21, 'dihedral': -14, 'sweep': 0.1,
}
import json, os
_fit = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fit.json')
if os.path.exists(_fit) and '--nofit' not in argv:
    P.update({k: v for k, v in json.load(open(_fit))['params'].items()})
for kv in (arg('--p') or '').split(','):
    if '=' in kv:
        k, val = kv.split('='); P[k] = float(val)

n_a, n_b = V(-0.5, 0, -0.01), V(-0.2, 0, -0.3)
n_mid = lerp(n_a, n_b, 0.5)
n_dir = V(-math.cos(math.radians(P['neck_angle'])), 0, math.sin(math.radians(P['neck_angle'])))
n_tip = n_mid + n_dir * P['neck_len']
k_front = lerp(n_a, n_tip, P['fold_t'])
k_back = lerp(n_b, n_tip, P['fold_t'])
k_mid = lerp(k_front, k_back, 0.5)
h_dir = V(-math.cos(math.radians(P['head_angle'])), 0, -math.sin(math.radians(P['head_angle'])))
head_tip = k_mid + h_dir * P['head_len']
neck, head = [], []
for s in (1, -1):
    r0 = n_mid + V(0, 0.13 * s, 0)
    r1 = k_mid + V(0, 0.035 * s, 0)
    neck += [(n_a, r0, r1, k_front), (r0, n_b, k_back, r1)]
    hr = k_mid + V(0, 0.02 * s, 0.01)
    head += [(k_front, hr, head_tip), (hr, k_back, head_tip), (k_front, r1, hr), (r1, k_back, hr)]
make('neck', neck)
make('head', head)   # separate so the web intro can reverse-fold it

t_a, t_b = V(0.5, 0, -0.01), V(0.2, 0, -0.3)
t_mid = lerp(t_a, t_b, 0.5)
t_dir = V(math.cos(math.radians(P['tail_angle'])), 0, math.sin(math.radians(P['tail_angle'])))
t_tip = t_mid + t_dir * P['tail_len']
make('tail', flap(t_a, t_b, t_tip, 0.13))

# ----------------------------------------------------------------- wings
# Wing = the bird base's flap: an isoceles triangle on the full hinge,
# 1.21 long, with the paper's diagonal as a centre crease. Slight dihedral
# and the tip swept back a little, as when a crane is shaped by hand.
WING_LEN = P['wing_len']
DIHEDRAL = math.radians(P['dihedral'])
SWEEP = P['sweep']
# The back: a puffed crane shows a raised diamond between the wings, its
# spine a mountain fold from neck to tail. Without it both wings read as one
# flat sheet. Each half of the back belongs to its wing, and the wings hinge
# on the spine, so the back stays closed while they flap.
BACK_W = P.get('back_w', 0.11)    # half-width of the back at its widest
BACK_H = P.get('back_h', 0.075)   # spine height above the wing roots
SPINE = V(0, 0, BACK_H)
for name, s in (('wing_L', 1), ('wing_R', -1)):
    tip = V(SWEEP, s * WING_LEN * math.cos(DIHEDRAL), WING_LEN * math.sin(DIHEDRAL))
    eave = V(0, s * BACK_W, 0)
    make(name, [(RF, eave, SPINE), (eave, RB, SPINE),     # half of the back
                (RF, tip, eave), (eave, tip, RB)])        # wing, creased along eave-tip

# ---------------------------------------------------------- centre & fit
objs = [o for o in bpy.data.objects if o.type == 'MESH']
dg = bpy.context.evaluated_depsgraph_get()
pts = []
for o in objs:
    e = o.evaluated_get(dg)
    pts += [o.matrix_world @ v.co for v in e.data.vertices]
lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
c = (lo + hi) / 2
for o in objs:
    o.location -= c
# Pivots for the web animation (exported as empty nodes):
#  pivot_neck  - the neck turns toward the pointer around here
#  pivot_hinge - the wings flap around the spine line (along x) through here
#  pivot_tail  - the tail's reverse fold turns around here
#  pivot_head  - the head's reverse fold turns around here
for name, p in (('pivot_neck', n_mid), ('pivot_hinge', SPINE),
                ('pivot_tail', t_mid), ('pivot_head', k_mid)):
    e = bpy.data.objects.new(name, None)
    e.location = p - c
    bpy.context.collection.objects.link(e)

# ------------------------------------------------------------- preview
def look(cam, az, el, dist=8.0, target=Vector((0, 0, 0.1))):
    """Camera on a sphere around the crane. az=0 looks at the crane's left
    side (neck on screen-left); positive az swings toward the front."""
    a, e = math.radians(az), math.radians(el)
    cam.location = target + Vector((-math.sin(a) * math.cos(e), -math.cos(a) * math.cos(e), math.sin(e))) * dist
    cam.rotation_euler = (target - cam.location).to_track_quat('-Z', 'Y').to_euler()

if arg('--render') or arg('--fit'):
    scn = bpy.context.scene
    scn.render.resolution_x = scn.render.resolution_y = 300 if arg('--fit') else 900
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    cam.data.type = 'ORTHO'
    cam.data.ortho_scale = 3.2
    scn.collection.objects.link(cam); scn.camera = cam

if arg('--render'):
    scn.render.engine = 'BLENDER_EEVEE'
    scn.render.film_transparent = True
    world = bpy.data.worlds.new('w'); scn.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes['Background']
    bg.inputs[0].default_value = (0.85, 0.83, 0.8, 1)
    bg.inputs[1].default_value = 0.35
    mat = bpy.data.materials.new('paper'); mat.use_nodes = True
    bsdf = mat.node_tree.nodes['Principled BSDF']
    bsdf.inputs['Base Color'].default_value = (0.9, 0.88, 0.84, 1)
    bsdf.inputs['Roughness'].default_value = 0.85
    for o in objs:
        o.data.materials.clear(); o.data.materials.append(mat)
    sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
    sun.data.energy = 4.0
    sun.data.angle = math.radians(8)
    sun.rotation_euler = (math.radians(40), math.radians(25), math.radians(-60))
    scn.collection.objects.link(sun)
    az, el = (float(x) for x in (arg('--view') or f"{P.get('az', 40)},{P.get('el', 5)}").split(','))
    look(cam, az, el)
    scn.render.filepath = arg('--render')
    bpy.ops.render.render(write_still=True)

if arg('--fit'):
    # Flat silhouettes over a grid of views, for comparing with the mark.
    scn.render.engine = 'BLENDER_WORKBENCH'
    scn.display.shading.light = 'FLAT'
    scn.display.shading.color_type = 'SINGLE'
    scn.display.shading.single_color = (0, 0, 0)
    scn.display.shading.background_type = 'VIEWPORT'
    scn.render.film_transparent = True
    import os
    os.makedirs(arg('--fit'), exist_ok=True)
    azs = [int(x) for x in (arg('--az') or '20,30,40,50,60,70,80,90').split(',')]
    els = [int(x) for x in (arg('--el') or '0,10,20,30,40').split(',')]
    for az in azs:
        for el in els:
            look(cam, az, el)
            scn.render.filepath = os.path.join(arg('--fit'), f'v_{az}_{el}.png')
            bpy.ops.render.render(write_still=True)

if arg('--export'):
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.export_scene.gltf(
        filepath=arg('--export'), export_format='GLB', use_selection=True, export_extras=False,
        export_apply=True, export_normals=True, export_materials='NONE',
        export_yup=True,
    )
if arg('--json'):
    # Compact export for the web page: world-space triangles per part (modifiers
    # applied), converted to glTF's Y-up axes, plus the pivots. Avoids shipping
    # a glTF loader just to read 254 triangles.
    import json
    dg = bpy.context.evaluated_depsgraph_get()
    yup = lambda v: [round(v.x, 4), round(v.z, 4), round(-v.y, 4)]
    parts = {}
    for o in objs:
        ev = o.evaluated_get(dg)
        me = ev.to_mesh(); me.calc_loop_triangles()
        mw = o.matrix_world
        tris = parts.setdefault(o.name, [])
        for t in me.loop_triangles:
            for i in t.vertices:
                tris += yup(mw @ me.vertices[i].co)
        ev.to_mesh_clear()
    piv = {o.name: yup(o.matrix_world.translation) for o in bpy.data.objects if o.name.startswith('pivot_')}
    with open(arg('--json'), 'w') as fh:
        json.dump({'parts': parts, 'pivots': piv}, fh, separators=(',', ':'))
print('crane: done')
