"""
Search crane proportions so its silhouette matches the brand mark.

Coordinate descent over the parameters of build_crane.py, each kept inside a
range a real folded crane can have. The score of a parameter set is the best
silhouette IoU against the mark over a grid of camera views.

  ~/.venvs/imgtools/bin/python design/crane/fit_to_mark.py
"""
import json, os, subprocess, sys, tempfile, glob
from concurrent.futures import ThreadPoolExecutor
import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
BLENDER = os.environ.get('BLENDER', '/Applications/Blender.app/Contents/MacOS/Blender')
if not os.path.exists(BLENDER):
    BLENDER = '/opt/homebrew/Caskroom/blender/5.3.0/Blender.app/Contents/MacOS/Blender'
MARK = os.path.join(ROOT, 'docs/public/images/crane-mark.png')

# name: (start, lo, hi, step)
SPACE = {
    'neck_angle': (74, 55, 85, 6),
    'neck_len': (1.2, 1.0, 1.5, 0.1),
    'head_len': (0.26, 0.18, 0.32, 0.04),
    'head_angle': (28, 15, 45, 6),
    'fold_t': (0.8, 0.72, 0.88, 0.04),
    'tail_angle': (70, 55, 85, 6),
    'tail_len': (1.45, 1.0, 1.6, 0.1),
    'wing_len': (1.21, 1.05, 1.35, 0.06),   # set by the fold; only small freedom
    'dihedral': (-14, -25, 10, 5),
    'sweep': (0.1, -0.1, 0.4, 0.08),
}
AZ = '40,50,60,70,80,90'
EL = '10,20,30,40,50'

def mask(path, size=256):
    a = np.array(Image.open(path).convert('RGBA'))[:, :, 3] > 40
    ys, xs = np.nonzero(a)
    if len(xs) == 0:
        return np.zeros((size, size), bool)
    a = a[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
    h, w = a.shape; k = size / max(h, w)
    im = Image.fromarray((a * 255).astype('uint8')).resize((max(1, round(w * k)), max(1, round(h * k))))
    m = np.array(im) > 127
    out = np.zeros((size, size), bool)
    y0, x0 = (size - m.shape[0]) // 2, (size - m.shape[1]) // 2
    out[y0:y0 + m.shape[0], x0:x0 + m.shape[1]] = m
    return out

REF = mask(MARK)

def score(params):
    d = tempfile.mkdtemp(prefix='crfit_')
    p = ','.join(f'{k}={v:.4f}' for k, v in params.items())
    subprocess.run([BLENDER, '--background', '--factory-startup', '--python', os.path.join(HERE, 'build_crane.py'),
                    '--', '--fit', d, '--az', AZ, '--el', EL, '--p', p],
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True)
    best = (0, '')
    for f in glob.glob(os.path.join(d, 'v_*.png')):
        M = mask(f)
        iou = (REF & M).sum() / (REF | M).sum()
        best = max(best, (iou, os.path.basename(f)))
        os.remove(f)
    os.rmdir(d)
    return best

def clamp(k, v):
    _, lo, hi, _ = SPACE[k]
    return min(hi, max(lo, v))

def main():
    cur = {k: v[0] for k, v in SPACE.items()}
    step = {k: v[3] for k, v in SPACE.items()}
    best, view = score(cur)
    print(f'start {best:.3f} {view}', flush=True)
    with ThreadPoolExecutor(max_workers=os.cpu_count() or 4) as ex:
        for rnd in range(6):
            cands = []
            for k in SPACE:
                for sgn in (-1, 1):
                    c = dict(cur); c[k] = clamp(k, cur[k] + sgn * step[k])
                    if c[k] != cur[k]:
                        cands.append((k, c))
            results = list(ex.map(lambda kc: (score(kc[1]), kc), cands))
            # take every improving move, one per parameter, then re-score together
            improved = {}
            for (s, v), (k, c) in results:
                if s > best and (k not in improved or s > improved[k][0]):
                    improved[k] = (s, c[k])
            if improved:
                trial = dict(cur)
                for k, (_, val) in improved.items():
                    trial[k] = val
                s, v = score(trial)
                if s <= best:   # combined move overshot; keep the single best one
                    k, (s, val) = max(improved.items(), key=lambda kv: kv[1][0])
                    trial = dict(cur); trial[k] = val
                    s, v = score(trial)
                cur, best, view = trial, s, v
            else:
                step = {k: v / 2 for k, v in step.items()}
            print(f'round {rnd} {best:.3f} {view} ' + json.dumps({k: round(v, 3) for k, v in cur.items()}), flush=True)
    json.dump({'params': cur, 'iou': best, 'view': view}, open(os.path.join(HERE, 'fit.json'), 'w'), indent=2)

if __name__ == '__main__':
    main()
