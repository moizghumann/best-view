"""film.py in.ply: takes out the measured film between the antenna mounts, after paint.py places.

On the three antenna levels the photos often match the ground behind the mounts, which leaves a brown film
in the air. Measured points stay within 5 cm of the parts placed by eye. Farther from the whole model, only
dark ones among dark ones stay: the loose cables, which the model leaves out. The fitted parts have the
points laid on them by paint.py, so measured ones there would draw them twice. Changes clean/pol/stay.npy."""
import sys
import cv2
import numpy as np
from cloud import read
import tower, ladders, antennas

G = 132.0566
LEVELS = ((36.5, 43.4), (46.6, 51.2), (56, 62.5))
FAR, CELL = .05, .02
BY_EYE = ('mount', 'radio')
points = read(sys.argv[1]); stay = np.load('clean/pol/stay.npy')
h = points['z'][:] - np.float32(G)
i = np.flatnonzero(stay & np.logical_or.reduce([(h > lo) & (h < hi) for lo, hi in LEVELS]))
P = np.stack([points['x'][i], h[i], -points['y'][i]], 1)
bright = np.max([points[k][i] for k in ('red', 'green', 'blue')], 0)

def distance(parts):
    """How far each measured point is from these parts, by way of closely spaced points on them."""
    T = np.concatenate([np.asarray(V)[np.asarray(F)] for _, V, F, _ in parts]).astype(np.float32)
    middle = T.mean(1)[:, 1]; T = T[(middle > 36) & (middle < 63)]
    rng = np.random.default_rng(0)
    area = np.linalg.norm(np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0]), axis=1) / 2
    t = np.repeat(np.arange(len(T)), np.floor(area / .008**2 + rng.random(len(T))).astype(int))
    r = rng.random((len(t), 2)).astype(np.float32); over = r.sum(1) > 1; r[over] = 1 - r[over]
    Q = T[t, 0] + (T[t, 1] - T[t, 0]) * r[:, :1] + (T[t, 2] - T[t, 0]) * r[:, 1:]
    away = np.full(len(P), 9., np.float32); size = np.array([600, 38, 600])
    for lo in np.arange(36.5, 62.5, .5):
        here = np.flatnonzero((P[:, 1] >= lo) & (P[:, 1] < lo + .5))
        if not len(here): continue
        corner = np.array([-5, lo - .12, -7], np.float32)
        q = ((Q[(Q[:, 1] > lo - .12) & (Q[:, 1] < lo + .62)] - corner) / CELL).astype(int); q = q[((q >= 0) & (q < size)).all(1)]
        empty = np.ones((size[1], size[0], size[2]), np.uint8); empty[q[:, 1], q[:, 0], q[:, 2]] = 0
        flat = np.stack([cv2.distanceTransform(s, cv2.DIST_L2, 5) if (s == 0).any() else np.full(s.shape, 99, np.float32) for s in empty]); near = flat.copy()
        for s in range(1, 7): near[:-s] = np.minimum(near[:-s], np.hypot(flat[s:], s)); near[s:] = np.minimum(near[s:], np.hypot(flat[:-s], s))
        p = ((P[here] - corner) / CELL).astype(int); ok = ((p >= 0) & (p < size)).all(1); away[here[ok]] = near[p[ok, 1], p[ok, 0], p[ok, 2]] * CELL
    return away
parts = tower.frame_parts() + ladders.ladder_parts() + antennas.antenna_parts()[0]
beside = distance([p for p in parts if p[3] in BY_EYE]) < FAR
far = ~beside & (distance([p for p in parts if p[3] not in BY_EYE]) >= FAR)

# A cable is dark, and so is what is around it.
size = np.array([350, 680, 350]); q = ((P - [-6, 36, -8]) / .04).astype(np.int64); inside = ((q >= 0) & (q < size)).all(1); q = np.clip(q, 0, size - 1)
key = (q[:, 0] * size[1] + q[:, 1]) * size[2] + q[:, 2]
def around(values):
    a = np.bincount(key, values, size.prod()).astype(np.float32).reshape(size)
    for axis in range(3):
        b = a.copy(); on = [slice(None)] * 3; back = [slice(None)] * 3; on[axis] = slice(1, None); back[axis] = slice(0, -1)
        b[tuple(on)] += a[tuple(back)]; b[tuple(back)] += a[tuple(on)]; a = b
    return a.ravel()[key]
count = around(np.ones(len(P))); dark = around((bright < 62).astype(float)) / np.maximum(count, 1)
cable = inside & (bright < 88) & (dark > .38) & (count > 60)
keep = beside | (far & cable)
stay[i[~keep]] = False
np.save('clean/pol/stay.npy', stay)
print('film taken out', int((far & ~cable).sum()), '; second copies of fitted parts', int((~far & ~beside).sum()),
      '; kept by the mounts and boxes', int(beside.sum()), '; loose cables kept', int((far & cable).sum()))
