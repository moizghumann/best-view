"""Adds to a mesh the thin steel that it left out but the points show.

OpenMVS drops bars that are only a few points across. Here every point that is far from the mesh is
turned into a little solid, and points in a row grow together into a bar.
Runs inside the OpenDroneMap image: see scripts/tower-mesh.sh.
Usage: thin_parts.py <project folder> <folder in it with the points>
Reads tower-mesh/mesh.ply and writes tower-mesh/whole.ply.
"""
import os
import sys

import cv2
import numpy as np

REACH = 7               # metres around the middle of the tower that its steel can be
FOOT = 1.5              # metres above the ground where the fence and the sheds end
STEP = 0.025            # metres between the samples of the solid
NEAR = 0.06             # a point this close to the mesh is already in it
ALONE = 0.12, 10        # a point with fewer than 10 others within 12 cm or so is noise
FULL = 0.16             # how full of points a spot must be to be solid


def read_ply(path):
    raw = open(path, 'rb').read()
    start = raw.index(b'end_header\n') + len(b'end_header\n')
    kinds = {b'float32': '<f4', b'float': '<f4', b'uint8': 'u1', b'uchar': 'u1'}
    found, fields, count = {}, [], 0
    lines = raw[:start].split(b'\n')
    for line in lines + [b'element end 0']:
        if line.startswith(b'element'):
            if fields:
                found[name] = np.frombuffer(raw, fields, count, start)
                start += found[name].nbytes
            _, name, count = line.split()
            count, fields = int(count), []
        elif line.startswith(b'property list'):
            fields = [('n', 'u1'), ('corners', '<i4', 3)]
        elif line.startswith(b'property'):
            _, kind, field = line.split()
            fields.append((field.decode(), kinds[kind]))
    at = found[b'vertex']
    return np.stack([at['x'], at['y'], at['z']], 1).astype(np.float64), \
        found[b'face']['corners'] if b'face' in found else None


def cells(points, size, low):
    """One number for the cube that each point is in."""
    x, y, z = (np.floor((points - low) / size).astype(np.int64) + 2).T
    return (x << 42) | (y << 21) | z


AROUND = [(x << 42) + (y << 21) + z for x in (-1, 0, 1) for y in (-1, 0, 1) for z in (-1, 0, 1)]


def add(cloud, mesh, faces, east, north):
    middle = np.array([east, north])
    away = np.hypot(*(cloud[:, :2] - middle).T)
    lowest = np.percentile(cloud[(away > 8) & (away < 20), 2], 20) + FOOT
    reach = REACH
    cloud = cloud[(away < reach) & (cloud[:, 2] > lowest)]
    low = np.array([east - reach, north - reach, lowest]) - 1

    # Leave out what the mesh has: fill the cubes that its surface passes through.
    a, b, c = (mesh[faces[:, k]] for k in range(3))
    close = (np.hypot(*(a[:, :2] - middle).T) < reach + 1) & (a[:, 2] > lowest - 1)
    a, b, c = a[close], b[close], c[close]
    area = np.linalg.norm(np.cross(b - a, c - a), axis=1) / 2
    many = np.ceil(area / (NEAR / 2) ** 2).astype(int).clip(1, 4000)
    which = np.repeat(np.arange(len(a)), many)
    u, v = np.random.default_rng(1).random((2, len(which)))
    over = u + v > 1
    u[over], v[over] = 1 - u[over], 1 - v[over]
    surface = a[which] + u[:, None] * (b - a)[which] + v[:, None] * (c - a)[which]
    filled = np.unique(cells(surface, NEAR, low))
    filled = np.unique(np.concatenate([filled + step for step in AROUND]))
    left = cloud[~np.isin(cells(cloud, NEAR, low), filled)]

    size, fewest = ALONE
    cube, counts = np.unique(cells(left, size / 2, low), return_counts=True)
    own = cells(left, size / 2, low)
    near = np.zeros(len(left), int)
    for step in AROUND:
        at = np.searchsorted(cube, own + step).clip(max=len(cube) - 1)
        near += np.where(cube[at] == own + step, counts[at], 0)
    left = left[near > fewest]
    print(f'{len(cloud)} points on the tower, {len(left)} of them not in the mesh')

    # How full of points it is around each sample, a metre of height at a time.
    wide = int(2 * (reach + 1) / STEP)
    tall = int((left[:, 2].max() - low[2]) / STEP) + 8
    spots = np.floor((left - low) / STEP).astype(np.int64)
    spots = spots[np.argsort(spots[:, 2])]
    slab, edge = 40, 3
    total, weight, quads = [], [], []
    for bottom in range(0, tall, slab):
        first, last = np.searchsorted(spots[:, 2], [bottom - 2 * edge, bottom + slab + 2 * edge])
        if first == last:
            continue
        here = spots[first:last]
        solid = np.zeros((slab + 4 * edge, wide, wide), np.float32)
        solid[here[:, 2] - bottom + 2 * edge, here[:, 0], here[:, 1]] = 1
        solid = np.stack([cv2.GaussianBlur(layer, (5, 5), 1.0) for layer in solid])
        kernel = np.exp(-np.arange(-2, 3) ** 2 / 2)
        kernel /= kernel.sum()
        solid = sum(k * np.roll(solid, shift, 0) for k, shift in zip(kernel, range(-2, 3))) / kernel.max()
        solid = solid[edge:-edge]                     # starts edge layers under the slab
        inside = solid > FULL
        for axis in range(3):
            one, two = np.moveaxis(solid, axis, 0)[:-1], np.moveaxis(solid, axis, 0)[1:]
            cross = np.moveaxis(np.moveaxis(inside, axis, 0)[:-1] != np.moveaxis(inside, axis, 0)[1:], 0, axis)
            at = np.argwhere(cross)
            # Each layer belongs to one slab. The rest is there so that the edges match.
            at = at[(at[:, 0] >= edge) & (at[:, 0] < edge + slab) & (at.min(1) > 0)]
            nxt = at.copy()
            nxt[:, axis] += 1
            f, g = solid[tuple(at.T)], solid[tuple(nxt.T)]
            spot = at.astype(np.float64)
            spot[:, axis] += (FULL - f) / (g - f)
            spot[:, 0] += bottom - edge
            p, q = [k for k in range(3) if k != axis]
            corners = []
            for dp, dq in ((0, 0), (1, 0), (1, 1), (0, 1)):
                cell = at.copy()
                cell[:, 0] += bottom - edge
                cell[:, p] -= dp
                cell[:, q] -= dq
                corners.append((cell[:, 0] << 42) + (cell[:, 1] << 21) + cell[:, 2])
            quad = np.stack(corners, 1)
            flip = (f > g) ^ (axis == 1)
            quad[~flip] = quad[~flip][:, ::-1]
            quads.append(quad)
            total.append(np.repeat(spot, 4, 0))
            weight.append(np.stack(corners, 1).ravel())
    quads, key, total = np.concatenate(quads), np.concatenate(weight), np.concatenate(total)
    names, back = np.unique(key, return_inverse=True)
    count = np.bincount(back)
    middle_of = np.stack([np.bincount(back, total[:, k]) / count for k in (1, 2, 0)], 1)
    vertices = low + (middle_of + 0.5) * STEP
    quads = np.searchsorted(names, quads)
    more = np.concatenate([quads[:, [0, 1, 2]], quads[:, [0, 2, 3]]])
    print(f'{len(faces)} faces, and {len(more)} more for the thin parts')
    return np.concatenate([mesh, vertices]), np.concatenate([faces, more + len(mesh)])


if __name__ == '__main__':
    project, source = sys.argv[1:]
    cloud, _ = read_ply(next(
        path for path in (f'{project}/{source}/points.ply', f'{project}/{source}/scene_dense_dense_filtered.ply')
        if os.path.exists(path)))
    mesh, faces = read_ply(f'{project}/tower-mesh/mesh.ply')
    vertices, faces = add(cloud, mesh, faces, *np.loadtxt(f'{project}/tower-mesh/middle.txt'))
    with open(f'{project}/tower-mesh/whole.ply', 'wb') as out:
        out.write(f'ply\nformat binary_little_endian 1.0\nelement vertex {len(vertices)}\n'
                  'property float x\nproperty float y\nproperty float z\n'
                  f'element face {len(faces)}\nproperty list uchar int vertex_indices\nend_header\n'.encode())
        out.write(vertices.astype('<f4').tobytes())
        rows = np.empty(len(faces), [('n', 'u1'), ('corners', '<i4', 3)])
        rows['n'], rows['corners'] = 3, faces
        out.write(rows.tobytes())
