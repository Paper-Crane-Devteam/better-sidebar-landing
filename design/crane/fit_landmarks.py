"""
Fit crane proportions and camera view to the brand mark by landmarks.

Silhouette IoU was a poor target: it rewarded a top-down view whose area
overlapped the mark while the shape was wrong. Landmarks map directly onto
proportions: beak, head top, tail tip, both wing tips and the keel.

The geometry formulas mirror build_crane.py. Each parameter is bounded to
what a folded crane can do, and lightly pulled toward the value the folds
give (regularisation), so the fit cannot drift into a non-crane.

  ~/.venvs/imgtools/bin/python design/crane/fit_landmarks.py
Writes design/crane/fit.json, which build_crane.py reads by default.
"""
import json, math, os
import numpy as np
from scipy.optimize import least_squares

HERE = os.path.dirname(os.path.abspath(__file__))

# Landmarks measured on docs/public/images/crane-mark.png (500x500, y down).
MARK = {
    'beak': (119, 200),
    'head_top': (156, 163),
    'tail_tip': (310, 60),
    'wing_far': (83, 376),
    'wing_near': (435, 410),
    'keel': (226, 429),
}

# name: (fold-given value, lo, hi, regularisation weight)
SPACE = {
    'neck_angle': (70, 55, 85, 0.0),
    'neck_len': (1.15, 0.95, 1.45, 0.5),
    'head_len': (0.24, 0.18, 0.32, 0.5),
    'head_angle': (28, 10, 45, 0.0),
    'fold_t': (0.8, 0.72, 0.88, 0.5),
    'tail_angle': (68, 55, 85, 0.0),
    'tail_len': (1.25, 0.95, 1.6, 0.5),
    'wing_len': (1.21, 1.1, 1.35, 2.0),
    'dihedral': (0, -25, 15, 0.0),
    'sweep': (0.1, -0.1, 0.45, 0.0),
    'az': (45, 10, 85, 0.0),
    'el': (20, 0, 45, 0.0),
}
KEYS = list(SPACE)

def landmarks(P):
    r = math.radians
    n_a, n_b = np.array([-0.5, 0, -0.01]), np.array([-0.2, 0, -0.3])
    n_mid = (n_a + n_b) / 2
    n_tip = n_mid + np.array([-math.cos(r(P['neck_angle'])), 0, math.sin(r(P['neck_angle']))]) * P['neck_len']
    k_front = n_a + (n_tip - n_a) * P['fold_t']
    k_back = n_b + (n_tip - n_b) * P['fold_t']
    k_mid = (k_front + k_back) / 2
    head_tip = k_mid + np.array([-math.cos(r(P['head_angle'])), 0, -math.sin(r(P['head_angle']))]) * P['head_len']
    t_a, t_b = np.array([0.5, 0, -0.01]), np.array([0.2, 0, -0.3])
    t_mid = (t_a + t_b) / 2
    t_tip = t_mid + np.array([math.cos(r(P['tail_angle'])), 0, math.sin(r(P['tail_angle']))]) * P['tail_len']
    d = r(P['dihedral'])
    wing = lambda s: np.array([P['sweep'], s * P['wing_len'] * math.cos(d), P['wing_len'] * math.sin(d)])
    return {
        'beak': head_tip, 'head_top': k_front + np.array([0, 0, 0.02]), 'tail_tip': t_tip,
        'wing_far': wing(1), 'wing_near': wing(-1), 'keel': np.array([0, 0, -0.36]),
    }

def project(p, az, el):
    """Orthographic camera as in build_crane.look(): returns (x right, y down)."""
    a, e = math.radians(az), math.radians(el)
    loc = np.array([-math.sin(a) * math.cos(e), -math.cos(a) * math.cos(e), math.sin(e)])
    f = -loc
    right = np.cross(f, [0, 0, 1]); right /= np.linalg.norm(right)
    up = np.cross(right, f)
    return np.array([p @ right, -(p @ up)])

def residuals(x, return_fit=False):
    P = dict(zip(KEYS, x))
    L = landmarks(P)
    names = list(MARK)
    A = np.array([project(L[n], P['az'], P['el']) for n in names])
    B = np.array([MARK[n] for n in names], float)
    # best scale + translation (no rotation: the camera has no roll)
    Ac, Bc = A - A.mean(0), B - B.mean(0)
    s = (Ac * Bc).sum() / (Ac * Ac).sum()
    res = (s * Ac - Bc).ravel() / 100.0
    reg = [SPACE[k][3] * (P[k] - SPACE[k][0]) / (SPACE[k][2] - SPACE[k][1]) for k in KEYS]
    if return_fit:
        return s * Ac + B.mean(0), B
    return np.concatenate([res, reg])

def main():
    x0 = np.array([SPACE[k][0] for k in KEYS], float)
    lo = np.array([SPACE[k][1] for k in KEYS], float)
    hi = np.array([SPACE[k][2] for k in KEYS], float)
    best = None
    # a few starts over the view, since the view is the least convex part
    for az in (25, 45, 65):
        for el in (10, 25, 40):
            x = x0.copy(); x[KEYS.index('az')] = az; x[KEYS.index('el')] = el
            r = least_squares(residuals, x, bounds=(lo, hi))
            if best is None or r.cost < best.cost:
                best = r
    P = dict(zip(KEYS, best.x.tolist()))
    fit, mark = residuals(best.x, True)
    err = np.linalg.norm(fit - mark, axis=1)
    for n, e, f, m in zip(MARK, err, fit, mark):
        print(f'{n:10s} mark {m.astype(int)}  fit {f.round().astype(int)}  err {e:5.1f}px')
    print('mean err %.1f px (of 500)' % err.mean())
    print(json.dumps({k: round(v, 3) for k, v in P.items()}))
    json.dump({'params': P, 'mean_err_px': float(err.mean())}, open(os.path.join(HERE, 'fit.json'), 'w'), indent=2)

if __name__ == '__main__':
    main()
