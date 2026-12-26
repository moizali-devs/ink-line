"""Handmade paper: long kozo strands over a short-fibre felt, as a seamless tile of 5.5 x 5.5 units.
R height, G fibre map, B cloud (thickness)."""

import math

import numpy as np
import torch
import torch.nn.functional as F

from brush import blur, dev, rand, splat


def make(N=2048, S=5.5):
    g = np.random.default_rng(4)
    u = N / S
    H = torch.zeros((N, N), device=dev)
    Fb = torch.zeros((N, N), device=dev)

    def strands(count, lo, hi, w, amp, bend, buf):
        n = 420
        L = g.uniform(lo, hi, count) * u
        a0 = g.uniform(0, 2 * math.pi, count)
        k = np.cumsum(g.normal(0, 1, (count, n)), 1)
        k -= np.linspace(0, 1, n) * k[:, -1:] * 0.4
        a = a0[:, None] + g.normal(0, bend, (count, 1)) * np.linspace(-1, 1, n) + k * bend * 0.035
        ds = L[:, None] / n
        x = g.uniform(0, N, (count, 1)) + np.cumsum(np.cos(a) * ds, 1)
        y = g.uniform(0, N, (count, 1)) + np.cumsum(np.sin(a) * ds, 1)
        t = np.linspace(0, 1, n)
        taper = np.minimum(1, 8 * np.minimum(t, 1 - t))
        am = g.uniform(0.35, 1, (count, 1)) * taper * ds * amp
        X = torch.tensor(x % N, device=dev).float().flatten()
        Y = torch.tensor(y % N, device=dev).float().flatten()
        V = torch.tensor(np.broadcast_to(am, x.shape).copy(), device=dev).float().flatten()
        tmp = torch.zeros((N + 1, N + 1), device=dev)
        splat(tmp, X, Y, V)
        tmp[0] += tmp[N]
        tmp[:, 0] += tmp[:, N]
        buf += wrap(tmp[:N, :N], w)

    def wrap(a, s):
        p = int(4 * s + 2)
        b = torch.cat([a[-p:], a, a[:p]])
        b = torch.cat([b[:, -p:], b, b[:, :p]], 1)
        return blur(b, s)[p:-p, p:-p]

    def tn(cell, seed, o):
        t = 0
        for i in range(o):
            k = int(N / (cell / 2**i))
            a = rand((k, k), seed + i)
            a = torch.cat([a, a, a])
            a = torch.cat([a, a, a], 1)
            t = (
                t
                + 0.6**i
                * F.interpolate(a[None, None], size=(3 * N, 3 * N), mode="bicubic", align_corners=False)[0, 0][
                    N : 2 * N, N : 2 * N
                ]
            )
        return (t - t.mean()) / t.std()

    strands(26000, 0.10, 0.5, 0.75, 0.55, 0.9, H)
    strands(5200, 0.5, 1.6, 0.8, 0.9, 0.9, H)
    strands(260, 1.2, 3.8, 1.5, 3.0, 1.0, H)
    strands(9000, 0.25, 1.2, 0.7, 1.0, 0.9, Fb)
    Fb += 0.55 * H
    strands(260, 1.0, 3.2, 1.1, 1.6, 1.1, Fb)
    h = (H - H.mean()) / H.std()
    h = 0.80 * h.clamp(-2, 4) + 0.30 * tn(5, 11, 2) + 0.16 * tn(60, 21, 3)
    h = (h - h.mean()) / h.std()
    f = Fb / torch.quantile(Fb.flatten()[::7], 0.97)
    cl = tn(420, 31, 4)
    return torch.stack([(h * 0.15 + 0.45).clamp(0, 1), f.clamp(0, 1), (0.5 + cl * 0.17).clamp(0, 1)])
