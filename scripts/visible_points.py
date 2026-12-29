"""Works out which photos see each point near the tower, and writes that for OpenMVS to mesh.

OpenDroneMap's own mesh is made for the ground, and turns steel lattice into blobs. OpenMVS makes a
better one, but it has to know which photos see each point, and the cloud that OpenDroneMap leaves
no longer says so. The depth maps do: a photo sees a point if its depth there is the point's.
Runs inside the OpenDroneMap image: see scripts/tower-mesh.sh.
Usage: visible_points.py <project folder> <folder in it with the points>
Writes tower-mesh/cloud.mvs, and tower-mesh/middle.txt with where the tower stands.
"""
import glob
import os
import struct
import sys

import numpy as np

project, source = sys.argv[1:]
source = f'{project}/{source}'
REACH = 20              # metres around the tower to make a mesh of
mvs = f'{project}/opensfm/undistorted/openmvs'
# How far apart, as a share of the distance, two depths may be and still be the same surface.
CLOSE = 0.006
# Metres around the tower where every point counts, and how many are enough for the ground outside it.
STEEL = 7.5
GROUND = 600_000
# Metres between points: OpenMVS merges closer ones anyway, but only after loading them all.
APART = 0.006
# Photos to keep for each point. More only fill the memory.
MOST = 16


def read_cloud(path):
    raw = open(path, 'rb').read()
    start = raw.index(b'end_header\n') + len(b'end_header\n')
    count = int(raw[:start].split(b'element vertex ')[1].split()[0])
    kinds = {b'float32': '<f4', b'float': '<f4', b'uint8': 'u1', b'uchar': 'u1'}
    fields = [line.split() for line in raw[:start].split(b'\n') if line.startswith(b'property')]
    cloud = np.frombuffer(raw, [(name.decode(), kinds[kind]) for _, kind, name in fields], count, start)
    return np.stack([cloud['x'], cloud['y'], cloud['z']], 1)


def read_depths(path):
    raw = open(path, 'rb').read()
    _, _, _, width, height, across, down, _, _ = struct.unpack_from('<HBBIIIIff', raw)
    at = 28
    at += 2 + struct.unpack_from('<H', raw, at)[0]
    ids = struct.unpack_from('<I', raw, at)[0]
    image, = struct.unpack_from('<I', raw, at + 4)
    at += 4 + 4 * ids
    numbers = np.frombuffer(raw, '<f8', 21, at)
    at += 21 * 8
    lens = numbers[:9].reshape(3, 3) * np.array([[across / width], [down / height], [1]])
    return image, lens, numbers[9:18].reshape(3, 3), numbers[18:], \
        np.frombuffer(raw, '<f4', across * down, at).reshape(down, across)


# The first is from scripts/tower-points.sh, the other from OpenDroneMap itself.
file = next(path for path in (f'{source}/points.ply', f'{source}/scene_dense_dense_filtered.ply') if os.path.exists(path))
points = read_cloud(file)
# The tower is the one thing near the middle of the flights that is taller than the trees.
cameras = np.mean([read_depths(path)[3] for path in glob.glob(f'{source}/depthmaps/*.dmap')], 0)
around = points[np.hypot(*(points[:, :2] - cameras[:2]).T) < 40]
high = around[around[:, 2] > np.percentile(around[:, 2], 20) + 25]
east, north = middle = np.median(high[:, :2], 0)
np.savetxt(f'{project}/tower-mesh/middle.txt', middle)
print(f'tower at {east:.2f} m east, {north:.2f} m north')
away = np.hypot(points[:, 0] - east, points[:, 1] - north)
steel, ground = points[away < STEEL], points[(away >= STEEL) & (away < REACH)]
cell = np.floor((steel - steel.min(0)) / APART).astype(np.int64)
size = cell.max(0) + 1
steel = steel[np.unique((cell[:, 0] * size[1] + cell[:, 1]) * size[2] + cell[:, 2], return_index=True)[1]]
del cell
points = np.concatenate([steel, np.random.default_rng(1).permutation(ground)[:GROUND]])


def seen_in(path):
    """The image's number, and the points it sees."""
    image, lens, turn, place, depths = read_depths(path)
    local = ((points - place) @ turn.T).astype(np.float32)
    ahead = np.flatnonzero(local[:, 2] > 0.5).astype(np.int32)
    u, v, z = (local[ahead] @ lens.T.astype(np.float32)).T
    x, y = np.rint(u / z).astype(np.int32), np.rint(v / z).astype(np.int32)
    down, across = depths.shape
    inside = (x >= 0) & (x < across) & (y >= 0) & (y < down)
    ahead, x, y, z = ahead[inside], x[inside], y[inside], z[inside]
    return image, ahead[np.abs(depths[y, x] - z) < CLOSE * z]


# Millions of points in hundreds of photos: what is seen goes to disk, or it fills the memory.
notes = f'{project}/tower-mesh/seen'
os.makedirs(notes, exist_ok=True)
views = np.zeros(len(points), np.int32)
images = []
for path in glob.glob(f'{source}/depthmaps/*.dmap'):
    image, seen = seen_in(path)
    views[seen] += 1
    np.save(f'{notes}/{image}.npy', seen)
    images.append(image)
images.sort()

keep = views >= 2
place_of = np.cumsum(keep) - 1
points, views = points[keep], views[keep]
print(f'{len(keep)} points, {len(points)} seen in two photos or more, {views.mean():.1f} photos each', flush=True)
seen_by, views = views, np.minimum(views, MOST)

# The scene that OpenMVS started from has the cameras. Keep that part and put these points after it.
# The layout is in OpenMVS, libs/MVS/Interface.h.
scene = open(f'{mvs}/scene.mvs', 'rb').read()
assert scene[:4] == b'MVSI'
version, = struct.unpack_from('<I', scene, 4)
at = 12


def number():
    global at
    at += 8
    return struct.unpack_from('<Q', scene, at - 8)[0]


def skip(size=1):
    """Skips a list, given the bytes that each thing in it takes. Text is a list of letters."""
    global at
    count = number()
    at += count * size


for _ in range(number()):               # platforms
    skip()
    for _ in range(number()):           # cameras: names, size, K, R, C
        skip()
        if version > 3:
            skip()
        at += (8 if version > 0 else 0) + 21 * 8
    skip(12 * 8)                        # poses: R, C
for _ in range(number()):               # images
    skip()
    if version > 4:
        skip()
    at += 12 + (4 if version > 2 else 0)
    if version > 6:
        at += 12
        skip(24)
sparse = number()
assert 0 < sparse < 50_000_000, sparse
at -= 8

# Each point is x, y, z, how many views, and then the image and its weight for each view.
starts = np.concatenate([[0], np.cumsum(20 + 8 * views)])
body = np.zeros(starts[-1] // 4, '<u4')
word = starts[:-1] // 4
for axis in range(3):
    body[word + axis] = points[:, axis].astype('<f4').view('<u4')
body[word + 3] = views
slot = word + 5
one = np.float32(1).view('<u4')
turn_of = np.zeros(len(points), np.int64)
for image in images:                    # in order, because OpenMVS expects each point's views sorted
    seen = np.load(f'{notes}/{image}.npy')
    seen = place_of[seen[keep[seen]]]
    # Every point keeps photos spread evenly over all that see it.
    nth, of = turn_of[seen], seen_by[seen]
    turn_of[seen] += 1
    kept = np.minimum(of, MOST)
    seen = seen[(nth + 1) * kept // of > nth * kept // of]
    body[slot[seen]] = image
    body[slot[seen] + 1] = one
    slot[seen] += 2
    os.remove(f'{notes}/{image}.npy')
os.rmdir(notes)
with open(f'{project}/tower-mesh/cloud.mvs', 'wb') as file:
    file.write(scene[:at])
    file.write(struct.pack('<Q', len(points)))
    body.tofile(file)
    file.write(struct.pack('<5Q', 0, 0, 0, 0, 0))   # no normals, colours or lines
    if version > 1:
        file.write(np.eye(4).tobytes())
    if version > 5:
        file.write(np.eye(3).tobytes() + np.zeros(6).tobytes())
