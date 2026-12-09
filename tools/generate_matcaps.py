"""Generates the default MatCaps in public/matcaps/ (512x512 PNG).

A MatCap is a picture of a lit sphere seen from the front: the pixel at (x, y) inside the
disc belongs to the surface normal n = (x, y, sqrt(1 - x^2 - y^2)), +y is the top row of the
image, +z points at the viewer. That is exactly how src/renderer/matcap.wgsl looks them up.
Outside the disc the rim normal is used (the picture is extended radially), so linear
filtering at the silhouette never blends in a background colour.

These images are made from scratch by this script, so they carry no third party licence
(CC0 / public domain). Run:  python3 tools/generate_matcaps.py
Needs numpy and Pillow.
"""
import os
import numpy as np
from PIL import Image

SIZE = 512
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'public', 'matcaps')


def sphere_normals(size=SIZE):
    ys, xs = np.mgrid[0:size, 0:size]
    x = (xs + 0.5) / size * 2.0 - 1.0
    y = 1.0 - (ys + 0.5) / size * 2.0
    r2 = x * x + y * y
    k = np.where(r2 > 1.0, 1.0 / np.sqrt(np.maximum(r2, 1e-9)), 1.0)   # edge extension
    x, y = x * k, y * k
    z = np.sqrt(np.clip(1.0 - x * x - y * y, 0.0, None))
    return np.stack([x, y, z], axis=-1)


def vec(*v):
    v = np.array(v, dtype=np.float64)
    return v / np.linalg.norm(v)


def dot(a, b):
    return np.sum(a * b, axis=-1)


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def blinn(n, light, shininess):
    h = vec(*(light + np.array([0.0, 0.0, 1.0])))
    return np.clip(dot(n, h), 0.0, 1.0) ** shininess


def reflection(n):
    # view vector is +z, r = 2 (n.v) n - v
    nz = n[..., 2:3]
    return 2.0 * nz * n - np.array([0.0, 0.0, 1.0])


def to_display(linear):
    return np.clip(linear, 0.0, 1.0) ** (1.0 / 2.2)


def col(*c):
    return np.array(c, dtype=np.float64)


def clay(n):
    key, fill = vec(-0.5, 0.6, 0.62), vec(0.7, -0.4, 0.3)
    base = col(0.62, 0.50, 0.42)
    diffuse = np.clip(dot(n, key), 0.0, 1.0)[..., None]
    bounce = np.clip(dot(n, fill), 0.0, 1.0)[..., None]
    c = base * (0.07 + 0.95 * diffuse + 0.12 * bounce) + 0.04 * blinn(n, key, 18.0)[..., None]
    return to_display(c)


def chrome(n):
    r = reflection(n)
    sky = np.where(r[..., 1:2] > 0, 1.0, 0.0)
    horizon = smoothstep(-0.05, 0.05, r[..., 1:2])
    up = np.clip(r[..., 1:2], 0.0, 1.0)
    sky_col = col(0.75, 0.85, 1.0) * (1.0 - up) + col(0.10, 0.28, 0.75) * up
    ground = col(0.16, 0.12, 0.10) * (0.4 + 0.6 * np.clip(-r[..., 1:2], 0, 1))
    env = ground * (1.0 - horizon) + sky_col * horizon * (0.85 + 0.15 * sky)
    box = (smoothstep(-0.75, -0.62, r[..., 0]) * (1 - smoothstep(-0.28, -0.15, r[..., 0]))
           * smoothstep(0.20, 0.30, r[..., 1]) * (1 - smoothstep(0.62, 0.72, r[..., 1])))
    env = env + 2.0 * box[..., None]
    return np.clip(env, 0.0, 1.0) * 0.95


def glossy_red(n):
    key = vec(-0.45, 0.65, 0.6)
    base = col(0.62, 0.02, 0.03)
    diffuse = np.clip(dot(n, key), 0.0, 1.0)[..., None]
    fres = ((1.0 - n[..., 2]) ** 3)[..., None]
    c = base * (0.10 + 1.0 * diffuse)
    c = c + (0.9 * blinn(n, key, 150.0) + 0.12 * blinn(n, key, 14.0))[..., None]
    c = c + 0.35 * fres * col(0.9, 0.5, 0.45)
    return to_display(c)


def jade(n):
    key = vec(-0.4, 0.7, 0.58)
    base = col(0.10, 0.50, 0.32)
    wrap = np.clip(dot(n, key) * 0.5 + 0.5, 0.0, 1.0)[..., None] ** 2
    glow = ((1.0 - n[..., 2]) ** 2)[..., None] * col(0.10, 0.45, 0.30)
    c = base * (0.15 + 1.0 * wrap) + 0.55 * glow + 0.55 * blinn(n, key, 60.0)[..., None]
    return to_display(c)


def hsv_to_rgb(h, s, v):
    i = np.floor(h * 6.0).astype(int) % 6
    f = h * 6.0 - np.floor(h * 6.0)
    p, q, t = v * (1 - s), v * (1 - f * s), v * (1 - (1 - f) * s)
    choices_r = [v, q, p, p, t, v]
    choices_g = [t, v, v, q, p, p]
    choices_b = [p, p, t, v, v, q]
    r = np.choose(i, choices_r)
    g = np.choose(i, choices_g)
    b = np.choose(i, choices_b)
    return np.stack([r, g, b], axis=-1)


def pearl(n):
    key = vec(-0.4, 0.6, 0.65)
    hue = np.mod(0.55 + 0.55 * (1.0 - n[..., 2]) + 0.18 * n[..., 0] - 0.10 * n[..., 1], 1.0)
    tint = hsv_to_rgb(hue, np.full_like(hue, 0.38), np.full_like(hue, 1.0))
    diffuse = np.clip(dot(n, key) * 0.5 + 0.5, 0.0, 1.0)[..., None]
    c = tint * (0.45 + 0.60 * diffuse) + 0.5 * blinn(n, key, 80.0)[..., None]
    return np.clip(c, 0.0, 1.0)


def toon(n):
    key = vec(-0.5, 0.6, 0.62)
    d = dot(n, key)
    band = np.where(d > 0.55, 1.0, np.where(d > 0.1, 0.62, 0.32))[..., None]
    c = col(0.98, 0.58, 0.18) * band
    c = np.where((blinn(n, key, 90.0) > 0.6)[..., None], col(1.0, 0.95, 0.85), c)
    c = np.where((n[..., 2] < 0.22)[..., None], col(0.12, 0.08, 0.05), c)   # outline
    return np.clip(c, 0.0, 1.0)


def normals(n):
    # debugging MatCap: the colour is the view-space normal. Red = right, green = up, blue = towards you.
    return n * 0.5 + 0.5


MATCAPS = {
    'clay': clay, 'chrome': chrome, 'glossy-red': glossy_red, 'jade': jade,
    'pearl': pearl, 'toon': toon, 'normals': normals,
}

if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    n = sphere_normals()
    for name, fn in MATCAPS.items():
        rgb = (np.clip(fn(n), 0.0, 1.0) * 255.0 + 0.5).astype(np.uint8)
        Image.fromarray(rgb, 'RGB').save(os.path.join(OUT, f'{name}.png'), optimize=True)
        print('wrote', name)
