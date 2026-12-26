"""Ink simulation: bristle brush, capillary bleed along paper fibres, washes. Offline only; the site plays the result back.
Every canvas keeps two maps: D, how much pigment dried here, and T, when the ink reached this point (0..1 of the beat)."""

import math

import numpy as np
import torch
import torch.nn.functional as F

dev = "cuda" if torch.cuda.is_available() else "cpu"


def rng(seed):
    return torch.Generator(device=dev).manual_seed(int(seed))


def rand(shape, seed):
    return torch.rand(shape, generator=rng(seed), device=dev)


def blur(a, s):
    if s <= 0.05:
        return a
    if s > 6:  # big blurs at low resolution
        k = max(2, int(s / 3))
        h, w = a.shape
        b = F.interpolate(a[None, None], size=(max(2, h // k), max(2, w // k)), mode="area")[0, 0]
        return F.interpolate(blur(b, s / k)[None, None], size=(h, w), mode="bicubic", align_corners=False)[0, 0]
    r = int(3 * s + 1)
    x = torch.arange(-r, r + 1, device=dev).float()
    g = torch.exp(-x * x / (2 * s * s))
    g /= g.sum()
    p = a[None, None]
    p = F.conv2d(F.pad(p, (r, r, 0, 0), mode="replicate"), g.view(1, 1, 1, -1))
    p = F.conv2d(F.pad(p, (0, 0, r, r), mode="replicate"), g.view(1, 1, -1, 1))
    return p[0, 0]


def noise(h, w, cell, seed, oct=1, aspect=1.0):
    out = 0
    amp = 1
    tot = 0
    for o in range(oct):
        c = cell / 2**o
        n = rand((1, 1, max(3, int(h / c) + 3), max(3, int(w / (c * aspect)) + 3)), seed * 31 + o)
        out = out + amp * F.interpolate(n, size=(h, w), mode="bicubic", align_corners=False)[0, 0].clamp(0, 1)
        tot += amp
        amp *= 0.55
    return out / tot


def noise1(n, cell, seed, rows=1):
    k = max(3, int(n / max(1, cell)) + 3)
    a = rand((1, rows, k), seed)
    return F.interpolate(a, size=n, mode="linear", align_corners=False)[0]


def splat(buf, x, y, v):
    h, w = buf.shape
    x0 = torch.floor(x)
    y0 = torch.floor(y)
    fx = x - x0
    fy = y - y0
    x0 = x0.long()
    y0 = y0.long()
    for dx, dy, wt in ((0, 0, (1 - fx) * (1 - fy)), (1, 0, fx * (1 - fy)), (0, 1, (1 - fx) * fy), (1, 1, fx * fy)):
        xi, yi = x0 + dx, y0 + dy
        ok = (xi >= 0) & (yi >= 0) & (xi < w) & (yi < h)
        buf.view(-1).index_add_(0, (yi * w + xi)[ok], (wt * v)[ok])


def curve(pts, step):
    """centripetal Catmull-Rom through [x, y, r, dry], evenly resampled"""
    P = np.array([list(p) + [0.0] * (4 - len(p)) for p in pts], float)
    keep = [0] + [i for i in range(1, len(P)) if np.hypot(*(P[i, :2] - P[i - 1, :2])) > 1e-4]
    P = P[keep]
    Q = np.vstack([2 * P[0] - P[1], P, 2 * P[-1] - P[-2]])
    out = []
    for i in range(1, len(Q) - 2):
        p0, p1, p2, p3 = Q[i - 1 : i + 3]
        d = lambda a, b: max(1e-4, np.hypot(*(a[:2] - b[:2])) ** 0.5)
        t0 = 0
        t1 = t0 + d(p0, p1)
        t2 = t1 + d(p1, p2)
        t3 = t2 + d(p2, p3)
        t = np.linspace(t1, t2, 60, endpoint=False)[:, None]
        a1 = (t1 - t) / (t1 - t0) * p0 + (t - t0) / (t1 - t0) * p1
        a2 = (t2 - t) / (t2 - t1) * p1 + (t - t1) / (t2 - t1) * p2
        a3 = (t3 - t) / (t3 - t2) * p2 + (t - t2) / (t3 - t2) * p3
        b1 = (t2 - t) / (t2 - t0) * a1 + (t - t0) / (t2 - t0) * a2
        b2 = (t3 - t) / (t3 - t1) * a2 + (t - t1) / (t3 - t1) * a3
        c = (t2 - t) / (t2 - t1) * b1 + (t - t1) / (t2 - t1) * b2
        lin = (t - t1) / (t2 - t1)
        lin = lin * lin * (3 - 2 * lin)
        c[:, 2:] = p1[2:] * (1 - lin) + p2[2:] * lin
        out.append(c)
    C = np.vstack(out + [P[-1:]])
    L = np.r_[0, np.cumsum(np.hypot(*np.diff(C[:, :2], axis=0).T))]
    n = max(8, int(L[-1] / step))
    s = np.linspace(0, L[-1], n)
    return np.stack([np.interp(s, L, C[:, k]) for k in range(4)], 1), L[-1]


class Canvas:
    def __init__(self, w, h, R, paper=None, ox=0.0):
        """w, h in paper units, R pixels per unit, y up"""
        self.w, self.h, self.R = w, h, R
        self.W, self.H = round(w * R), round(h * R)
        z = lambda v=0.0: torch.full((self.H, self.W), v, device=dev)
        self.cov = z()
        self.tone = z()
        self.T = z(9.0)
        self.D = z()
        self.seed = 1
        self.paper(paper, ox)

    def paper(self, tile, ox):
        yy = self.h - (torch.arange(self.H, device=dev) + 0.5) / self.R
        xx = ox + (torch.arange(self.W, device=dev) + 0.5) / self.R
        if tile is None:
            self.tooth = noise(self.H, self.W, 5, 5, 2)
            self.fib = self.tooth
            return
        S = 5.5
        g = torch.stack(torch.meshgrid((-yy / S) % 1.0, (xx / S) % 1.0, indexing="ij")[::-1], -1) * 2 - 1
        q = F.grid_sample(tile[None], g[None], mode="bilinear", padding_mode="border", align_corners=False)[0]
        self.tooth, self.fib = q[0], q[1]

    def calm(self, x, y):  # nothing random happens where one sheet's painting hands over to the next
        d = torch.minimum(torch.minimum(x, self.W - x), torch.minimum(y, self.H - y)) / self.R
        t = ((d - 0.05) / 0.7).clamp(0, 1)
        return t * t * (3 - 2 * t)

    def calmmap(self):
        return self.calm(
            torch.arange(self.W, device=dev).float()[None].expand(self.H, self.W),
            torch.arange(self.H, device=dev).float()[:, None].expand(self.H, self.W),
        )

    def px(self, pts):
        return [(p[0] * self.R, (self.h - p[1]) * self.R, p[2] * self.R, *(p[3:4])) for p in pts]

    def stroke(self, pts, t0, t1, tone=1.0, speed=None, streak=1.0, rough=1.0, seed=None):
        """pts: [x, y, half width, dryness 0..1] in units"""
        seed = seed or self.seed
        self.seed += 1
        C, L = curve(self.px(pts), 0.6)
        n = len(C)
        c = torch.tensor(C, device=dev).float()
        r = c[:, 2].clamp(min=0.45)
        dry = c[:, 3]
        rm = float(r.max())
        M = int(min(420, max(10, 3.0 * rm)))
        tan = torch.gradient(c[:, :2], dim=0)[0]
        lag = max(1.0, rm * 0.5) / 0.6
        k = torch.exp(-(torch.linspace(-2, 2, 2 * int(lag * 2) + 1, device=dev) ** 2))
        k /= k.sum()
        q = len(k) // 2
        tan = F.conv1d(F.pad(tan.T[None], (q, q), mode="replicate"), k.view(1, 1, -1).repeat(2, 1, 1), groups=2)[0].T
        tan = tan / tan.norm(dim=1, keepdim=True).clamp(min=1e-6)
        nor = torch.stack([-tan[:, 1], tan[:, 0]], 1)
        v = (torch.arange(M, device=dev) + rand((M,), seed + 7)) / M * 2 - 1
        u = (rand((M,), seed + 8) * 2 - 1) * torch.sqrt((1 - v * v).clamp(min=0)) * 0.92
        # bristle ink: long streaks along the stroke, clumps across it
        long = noise(M, n, max(2.0, M / 34), seed + 1, 2, aspect=max(6.0, rm * 3.2 / max(2.0, M / 34))).T
        clump = noise(M, n, max(3.0, M / 9), seed + 2, 1, aspect=max(8.0, rm * 7 / max(3.0, M / 9))).T
        th = 0.62 * long + 0.38 * clump
        th = (th - 0.5) * 1.9 + 0.5
        edge = 1 + rough * (
            0.10 * (noise1(n, rm * 5 / 0.6, seed + 3, 2) - 0.5) + 0.07 * (noise1(n, rm * 1.1 / 0.6, seed + 4, 2) - 0.5)
        )
        edge = 1 + (edge - 1) * self.calm(c[:, 0], c[:, 1])[None]
        w = torch.where(v[None] < 0, edge[0][:, None], edge[1][:, None])
        x = c[:, 0:1] + (nor[:, 0:1] * v * w + tan[:, 0:1] * u) * r[:, None]
        y = c[:, 1:2] + (nor[:, 1:2] * v * w + tan[:, 1:2] * u) * r[:, None]
        xi = x.long().clamp(0, self.W - 1)
        yi = y.long().clamp(0, self.H - 1)
        tooth = self.tooth[yi, xi]
        fall = v.abs() ** 3 * 0.25 * streak
        a = torch.sigmoid(
            (
                1.02
                - dry[:, None] * 1.05
                - fall * dry[:, None].clamp(0, 1)
                - th * (0.25 + 0.75 * dry[:, None]) * streak
                - (tooth - 0.5) * (0.12 + 1.1 * dry[:, None])
            )
            / 0.055
        )
        area = (2 * r[:, None] / M) * 0.6
        val = a * area
        splat(self.cov, x.flatten(), y.flatten(), val.flatten())
        splat(self.tone, x.flatten(), y.flatten(), (val * tone).flatten())
        s = torch.linspace(0, 1, n, device=dev)
        s = s if speed is None else torch.tensor(np.interp(np.linspace(0, 1, n), *zip(*speed)), device=dev).float()
        tt = (t0 + (t1 - t0) * s)[:, None].expand(n, M)
        ok = (a > 0.05) & (x > 0) & (y > 0) & (x < self.W) & (y < self.H)
        idx = (yi * self.W + xi)[ok]
        self.T.view(-1).scatter_reduce_(0, idx, tt[ok], reduce="amin")
        return L / self.R

    def drop(self, x, y, r, t0, t1, tone=1.0, seed=None, squash=(1.0, 0.0), rag=0.12):
        """a drop that lands and widens"""
        seed = seed or self.seed
        self.seed += 1
        yy, xx, X, Y = self.grid(x, y, r * 1.8 + 0.05)
        a = torch.atan2(Y, X)
        d = (
            torch.hypot(
                X * math.cos(squash[1]) + Y * math.sin(squash[1]),
                (-X * math.sin(squash[1]) + Y * math.cos(squash[1])) * squash[0],
            )
            / r
        )
        q = noise1(720, 90, seed)[0]
        q = torch.cat([q[:360], q[:360].flip(0)])
        e = q[((a / math.pi * 0.5 + 0.5) * 719).long()]
        d = d * (1 + rag * (e - 0.5))
        m = torch.sigmoid((1 - d) * r * self.R * 1.3)
        self.cov[yy, xx] += m * 1.6
        self.tone[yy, xx] += m * 1.6 * tone
        t = t0 + (t1 - t0) * d.clamp(0, 1.2)
        self.T[yy, xx] = torch.minimum(self.T[yy, xx], torch.where(m > 0.05, t, torch.tensor(9.0, device=dev)))

    def grid(self, x, y, r):
        R = self.R
        x0, x1 = max(0, int((x - r) * R)), min(self.W, int((x + r) * R) + 1)
        y0, y1 = max(0, int((self.h - y - r) * R)), min(self.H, int((self.h - y + r) * R) + 1)
        Y, X = torch.meshgrid(
            self.h - (torch.arange(y0, y1, device=dev) + 0.5) / R - y,
            (torch.arange(x0, x1, device=dev) + 0.5) / R - x,
            indexing="ij",
        )
        return slice(y0, y1), slice(x0, x1), X, Y

    def settle(self, bleed=1.0, seep=1.0, k=1.0):
        """dry everything laid so far into the paper: sharp core, feathered capillary edge, pooled rim, granulation"""
        cov = 1 - torch.exp(-2.4 * blur(self.cov, 0.55))
        tone = blur(self.tone, 0.8) / blur(self.cov, 0.8).clamp(min=1e-4)
        core = cov > 0.42
        q = -F.max_pool2d(-self.T[None, None], 5, 1, 2)[0, 0]
        self.T = torch.where(self.T > 2, q, self.T)
        core = core & (self.T < 2)
        d, T = front(core, torch.where(core, self.T, torch.tensor(9.0, device=dev)), self.fib, self.R, 44)
        u = self.R / 192
        load = blur(cov, 7 * u)
        calm = self.calmmap()
        patch = 0.5 + (noise(self.H, self.W, 150 * u, 77, 2) - 0.5) * calm
        reach = (6.5 * ((patch - 0.5).clamp(min=0) * 2.6) ** 1.4) * load.clamp(0.1, 1) * bleed * u + 0.3
        wick = torch.exp(-((d / (reach * 1.6)) ** 1.15)) * (~core)
        halo = torch.exp(-d / (9 * u * bleed + 0.1)) * 0.10 * load * (~core) * bleed
        deep = blur(cov, 5 * u)
        rim = (cov - deep).clamp(min=0) * 1.5
        pool = 0.5 + (noise(self.H, self.W, 210 * u, 78, 3) - 0.5) * calm
        gran = self.tooth - 0.5
        tonex = ext(torch.where(cov > 0.12, tone, torch.zeros_like(tone)), cov > 0.12)
        body = cov * (0.80 + 0.30 * rim + 0.42 * (pool - 0.35)) * (1 - 0.16 * gran)
        D = tonex * torch.maximum(body, wick * 0.72 * (0.55 + 0.6 * self.fib) + halo)
        self.D = self.D + D * k
        delay = d / self.R
        self.T0 = T + delay * 0.03 * seep
        self.cov = torch.zeros_like(cov)
        self.tone = torch.zeros_like(cov)
        return self

    def wash(
        self, x, y, r, t0, t1, tone=0.3, seed=1, rag=0.55, rim=0.9, mottled=0.35, backrun=0.0, soft=0.0, shape=None
    ):
        """a pool of thinned ink that spreads through the fibres from one point"""
        yy, xx, X, Y = self.grid(x, y, r * 1.75)
        h, w = X.shape
        u = self.R
        n = noise(h, w, r * u * 1.15, seed, 2)
        m = noise(h, w, r * u * 0.22, seed + 3, 3)
        d = torch.hypot(X, Y) / r if shape is None else shape(X, Y, r)
        fib = self.fib[yy, xx]
        d = d * (1 + rag * (n - 0.5) * 1.6 + 0.13 * (m - 0.5)) - 0.05 * (blur(fib, 1.0) - 0.4)
        inside = torch.sigmoid((1 - d) * r * u * (0.55 if soft <= 0 else 0.55 / (1 + 40 * soft)))
        e = (1 - d).clamp(min=0) * r
        D = (
            tone
            * inside
            * (
                0.72
                + rim * torch.exp(-e / 0.035) * 0.75
                + 0.28 * rim * torch.exp(-e / 0.16)
                + mottled * (n - 0.5) * 1.5
                + 0.25 * mottled * (m - 0.5)
                - 0.20 * (self.tooth[yy, xx] - 0.5)
            )
        )
        if backrun > 0:
            for i in range(4):
                q = rand((3,), seed + 40 + i)
                bx, by, br = (
                    (float(q[0]) - 0.5) * r * 1.1,
                    (float(q[1]) - 0.5) * r * 1.1,
                    (0.22 + 0.3 * float(q[2])) * r,
                )
                nn = noise(h, w, br * u * 0.5, seed + 50 + i, 3)
                b = torch.hypot(X - bx, Y - by) / br * (1 + 0.75 * (nn - 0.5))
                D = (
                    D * (1 - backrun * 0.42 * torch.sigmoid((1 - b) * 9))
                    + tone * backrun * 0.55 * torch.exp(-(((b - 1) / 0.055) ** 2)) * inside
                )
        was = self.D[yy, xx] > 0.02
        self.D[yy, xx] += D.clamp(min=0)
        t = t0 + (t1 - t0) * d.clamp(0, 1.25)
        self.T0 = getattr(self, "T0", torch.full_like(self.D, 9.0))
        self.T0[yy, xx] = torch.where(d < 1.3, torch.where(was, torch.minimum(self.T0[yy, xx], t), t), self.T0[yy, xx])


def front(core, T, fib, R, it):
    """distance the damp edge has crept from the ink, quicker along fibres; carries the arrival time outwards"""
    big = 1e3
    d = torch.where(core, 0.0, big)
    cost = 0.55 + 1.9 * (1 - fib).clamp(0, 1) ** 2
    for i in range(it):
        for dx, dy, l in (
            (1, 0, 1),
            (-1, 0, 1),
            (0, 1, 1),
            (0, -1, 1),
            (1, 1, 1.414),
            (1, -1, 1.414),
            (-1, 1, 1.414),
            (-1, -1, 1.414),
        ):
            nd = torch.roll(d, (dy, dx), (0, 1)) + cost * l
            nt = torch.roll(T, (dy, dx), (0, 1))
            m = nd < d
            d = torch.where(m, nd, d)
            T = torch.where(m, nt, T)
    return d, T


def ext(a, m, it=26):
    a = a * m
    w = m.float()
    for s in (1.5, 4, 10):
        b = blur(a, s)
        c = blur(w, s)
        fill = (w < 0.5) & (c > 1e-3)
        a = torch.where(fill, b / c.clamp(min=1e-3), a)
        w = torch.where(fill, torch.ones_like(w), w)
    return a
