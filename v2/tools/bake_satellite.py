# Bakes the registered satellite ground into plain world-aligned textures, so the runtime needs no custom shader:
# the legacy museum samples satellite-single-pass-v1.jpg through an affine world->UV map, a 256x256 thin-plate-spline
# UV-correction grid (aligns the photo to the OSM river) and an outpainted extension with a feathered seam.
# Here that is computed once, offline, per output pixel.  Usage: python3 -I bake_satellite.py <repo> <outDir>
import sys, json, numpy as np
from PIL import Image
repo, out = sys.argv[1], sys.argv[2]
T = repo + '/assets/terrain/'
photo = np.asarray(Image.open(T + 'satellite-single-pass-v1.jpg').convert('RGB'), dtype=np.float32)
ext = np.asarray(Image.open(T + 'satellite-expansion-v1.jpg').convert('RGB'), dtype=np.float32)
corr = np.frombuffer(open(T + 'satellite-uv-correction-v1.bin', 'rb').read(), dtype=np.uint8).reshape(256, 256, 4).astype(np.float32)
A = [0.00025253091310637864, 4.40479916308898e-7, 0.580736699491189, -7.55798430496509e-7, -0.00026425034633227124, 0.4979066536173544]
E = [0.00009728812509120913, 0.0000018595158552411593, 0.5355685531981587, -0.0000005714155248860683, -0.00010922020714511084, 0.4986371647063046]
SUR = np.array([161, 136, 109], np.float32)

def bilinear(img, u, v):  # u,v in [0,1], v=1 is the top row (TextureLoader flipY)
    h, w = img.shape[:2]
    px = np.clip(u, 0, 1) * w - .5; py = np.clip(1 - v, 0, 1) * h - .5
    x0 = np.floor(px).astype(int); y0 = np.floor(py).astype(int); fx = (px - x0)[..., None]; fy = (py - y0)[..., None]
    x1 = np.clip(x0 + 1, 0, w - 1); y1 = np.clip(y0 + 1, 0, h - 1); x0 = np.clip(x0, 0, w - 1); y0 = np.clip(y0, 0, h - 1)
    return (img[y0, x0] * (1 - fx) * (1 - fy) + img[y0, x1] * fx * (1 - fy) + img[y1, x0] * (1 - fx) * fy + img[y1, x1] * fx * fy)

def correction(u, v):  # grid row 0 at v=0
    px = np.clip(u, 0, 1) * 256 - .5; py = np.clip(v, 0, 1) * 256 - .5
    x0 = np.floor(px).astype(int); y0 = np.floor(py).astype(int); fx = (px - x0)[..., None]; fy = (py - y0)[..., None]
    x1 = np.clip(x0 + 1, 0, 255); y1 = np.clip(y0 + 1, 0, 255); x0 = np.clip(x0, 0, 255); y0 = np.clip(y0, 0, 255)
    c = corr[y0, x0] * (1 - fx) * (1 - fy) + corr[y0, x1] * fx * (1 - fy) + corr[y1, x0] * (1 - fx) * fy + corr[y1, x1] * fx * fy
    return (c[..., 0] - 128) / 127 * .08, (c[..., 1] - 128) / 127 * .08, c[..., 2] / 255

def smooth(t): t = np.clip(t, 0, 1); return t * t * (3 - 2 * t)

def ground(x, z):
    eu = E[0] * x + E[1] * z + E[2]; ev = E[3] * x + E[4] * z + E[5]
    inside_e = smooth(np.minimum.reduce([eu, 1 - eu, ev, 1 - ev]) / (1000 * 1e-4))
    col = SUR + (bilinear(ext, eu, ev) - SUR) * inside_e[..., None]
    u = A[0] * x + A[1] * z + A[2]; v = A[3] * x + A[4] * z + A[5]
    du, dv, conf = correction(u, v)
    cov = smooth(np.minimum(np.minimum(u, 1 - u) / (720 * 2.525e-4), np.minimum(v, 1 - v) / (720 * 2.643e-4))) * conf
    p = bilinear(photo, u + du, v + dv)
    return col + (p - col) * cov[..., None]

def bake(bounds, size, path, quality):
    x0, z0, x1, z1 = bounds; W, H = size
    xs = x0 + (np.arange(W) + .5) / W * (x1 - x0); zs = z0 + (np.arange(H) + .5) / H * (z1 - z0)
    X, Z = np.meshgrid(xs, zs)  # row 0 = min z (north)
    img = np.clip(ground(X, Z), 0, 255).astype(np.uint8)
    Image.fromarray(img).save(path, 'WEBP', quality=quality, method=6)
    return {'bounds': bounds, 'size': size}

meta = {'core': bake([-2600, -2500, 3160, 1980], [2048, 1592], out + '/ground-core.webp', 82),
        'ext': bake([-9000, -9000, 9000, 9000], [1024, 1024], out + '/ground-ext.webp', 78),
        'surround': SUR.tolist(),
        'source': 'satellite-single-pass-v1.jpg + satellite-uv-correction-v1.bin + satellite-expansion-v1.jpg (RocketTrip / Google Drive / Поверхность земли)'}
json.dump(meta, open(out + '/ground.json', 'w'))
print(json.dumps(meta))
