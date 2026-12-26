"""Paints every patch of ink on the long sheet, in paper units, and writes them to public/ink and src/patches.json.

python bake/compose.py                everything
python bake/compose.py wide w4 w4x    only these patches
"""

import argparse
import json
import math
import os
import time

import numpy as np
import torch
import torch.nn.functional as F
from PIL import Image, ImageDraw, ImageFont

import paper
from brush import Canvas, blur, curve, dev, noise
from name import DOTS, NAME, place

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "public", "ink")
RECTS = os.path.join(HERE, "..", "src", "patches.json")  # where each patch lies on the sheet
TILE = os.path.join(HERE, "out", "paper.pt")
FONT = os.path.join(HERE, "fonts", "Hurricane-Regular.ttf")
P = None  # the paper tile, loaded in main()
META = {}


def save(C, key, x, y, T=True):
    """x, y: lower left corner of the patch on the long sheet. T: keep the arrival times too"""
    D = (C.D.clamp(0, 3) / 3).sqrt()
    Image.fromarray((D * 255).round().byte().cpu().numpy()).convert("RGB").save(
        f"{OUT}/{key}-d.webp", quality=84, method=6
    )
    if T:
        t = (C.T0.clamp(0, 1) * 250 + 2).round().byte()[::2, ::2]
        Image.fromarray(t.cpu().numpy()).convert("RGB").save(f"{OUT}/{key}-t.webp", lossless=True, method=6)
    META[key] = [round(v, 4) for v in (x, y, C.w, C.h)]
    print(key, C.W, C.H, "max D", round(float(C.D.max()), 2), flush=True)


def text(C, s, x, y, size, t0, t1, tone=1.0, slant=0.25, seed=3):
    f = ImageFont.truetype(FONT, int(size * C.R))
    im = Image.new("L", (C.W, C.H), 0)
    d = ImageDraw.Draw(im)
    X, Y = x * C.R, (C.h - y) * C.R
    b = d.textbbox((X, Y), s, font=f, anchor="ls")
    d.text((X, Y), s, font=f, fill=255, anchor="ls")
    m = torch.tensor(np.array(im), device=dev).float() / 255
    yy, xx = torch.meshgrid(torch.arange(C.H, device=dev).float(), torch.arange(C.W, device=dev).float(), indexing="ij")
    q = ((xx - b[0] - slant * (Y - yy)) / max(1, b[2] - b[0])).clamp(0, 1)
    n = noise(C.H, C.W, 60 * C.R / 192, seed, 3)
    C.cov += m * 1.5
    C.tone += m * 1.5 * tone * (0.78 + 0.5 * n)
    C.T = torch.where(m > 0.05, torch.minimum(C.T, t0 + (t1 - t0) * q), C.T)
    return b[2] / C.R


def tick(C, x, y, s, t, tone=1.0):
    C.stroke(
        [
            (x, y + 0.1 * s, 0.016 * s, 0),
            (x + 0.12 * s, y - 0.02 * s, 0.045 * s, 0),
            (x + 0.2 * s, y + 0.04 * s, 0.02 * s, 0.1),
            (x + 0.46 * s, y + 0.38 * s, 0.012 * s, 0.3),
        ],
        t,
        t + 0.02,
        tone,
    )


def code(C, x, y, s, n, seed, t0, t1, tone, g=None, wide=1.0):
    """a function drawn as lines of brush, indented like code"""
    g = np.random.default_rng(seed)
    ind = 0
    for i in range(n):
        L = g.uniform(0.35, 1) * wide
        ind = 0 if i == 0 else int(np.clip(ind + g.choice([-1, 0, 0, 1]), 1, 3))
        xx = x + ind * 0.16 * s
        yy = y - i * 0.155 * s
        a = t0 + (t1 - t0) * i / n
        b = t0 + (t1 - t0) * (i + 0.9) / n
        if L > 0.62 * wide and g.random() < 0.7:
            k = L * g.uniform(0.25, 0.5)
            segs = [(0, k), (k + 0.09, L)]
        else:
            segs = [(0, L)]
        for p, q in segs:
            j = lambda: g.normal(0, 0.008 * s)
            w = 0.030 * s
            C.stroke(
                [
                    (xx + p * s, yy + j(), w * 0.8, 0),
                    (xx + (p + q) / 2 * s, yy + j(), w, 0.15),
                    (xx + q * s, yy + j(), w * 0.6, 0.45),
                ],
                a + (b - a) * p / L,
                a + (b - a) * q / L,
                tone * g.uniform(0.8, 1.1),
                seed=int(g.integers(1e6)),
            )


def voice(x0, x1, y, amp, seed, end=None):
    """one trembling line, two voices: a quick high one and a slow round one, taking turns"""
    g = np.random.default_rng(seed)
    pts = []
    x = x0
    who = 0
    while x < x1:
        L = g.uniform(1.5, 2.4)
        k = min(x + L, x1)
        while x < k:
            e = math.sin(math.pi * min(1, max(0, 1 - (k - x) / L))) ** 0.5
            if who == 0:
                pts += [
                    (x, y + amp * e * g.uniform(0.35, 1.1), 0.024, 0.25),
                    (x + 0.075, y - amp * e * g.uniform(0.0, 0.28), 0.038, 0.05),
                ]
                x += 0.155 * g.uniform(0.8, 1.3)
            else:
                pts += (
                    [
                        (x, y + amp * 0.16 * e, 0.035, 0.1),
                        (x + 0.17, y - amp * e * g.uniform(0.45, 0.85), 0.062, 0),
                        (x + 0.30, y - amp * 0.2 * e, 0.04, 0.1),
                        (x + 0.22, y + amp * 0.22 * e, 0.03, 0.1),
                    ]
                    if e > 0.55
                    else [(x, y - 0.05, 0.045, 0)]
                )
                x += 0.40 * g.uniform(0.85, 1.2)
        pts += [(x + 0.1, y, 0.03, 0.1), (x + 0.32, y + g.uniform(-0.04, 0.04), 0.026, 0.1)]
        x += 0.42
        who ^= 1
    return pts


def log(C, x, y, w, rows, t0, t1, n=274, h=0.17):
    per = math.ceil(n / rows)
    g = np.random.default_rng(9)
    for i in range(n):
        r, c = divmod(i, per)
        X = x + (c + (c // 10) * 0.8) * w
        Y = y - r * 0.32
        t = t0 + (t1 - t0) * i / n
        j = g.normal(0, 0.01, 3)
        C.stroke(
            [(X + j[0], Y + h * (1 + j[2] * 6), 0.013, 0), (X + j[1] - 0.01, Y, 0.017, 0.1)],
            t,
            t + 0.004,
            float(g.uniform(0.75, 1.05)),
            seed=int(g.integers(1e6)),
        )


def seal(key, rows, S, R, seed, rim=0.075):
    """carved Latin capitals, printed in cinnabar paste. Letters are the paper showing through"""
    N = int(S * R)
    C = Canvas(S, S, R, P)
    q = int(S * R * 0.86)
    im = Image.new("L", (N, N), 0)
    d = ImageDraw.Draw(im)
    a = (N - q) // 2
    d.rounded_rectangle((a, a, a + q, a + q), int(q * 0.07), fill=255)
    pad = q * rim
    H = (q - 2 * pad - (len(rows) - 1) * pad * 0.75) / len(rows)
    for i, row in enumerate(rows):
        y0 = a + pad * 1.2 + i * (H + pad * 0.75)
        W = q - 2.4 * pad
        f = ImageFont.truetype(os.path.join(HERE, "fonts", "Cinzel.ttf"), 400)
        f.set_variation_by_axes([640])
        b = f.getbbox(row, anchor="ls")
        t = Image.new("L", (b[2] - b[0] + 20, b[3] - b[1] + 20), 0)
        ImageDraw.Draw(t).text((10 - b[0], 10 - b[1]), row, font=f, fill=255, anchor="ls")
        t = t.resize((int(W), int(H - pad * 0.35)), 3)
        im.paste(0, (int(a + pad * 1.2), int(y0)), t)
    m = torch.tensor(np.array(im), device=dev).float() / 255
    u = R / 192
    dx = (noise(N, N, 40 * u, seed, 3) - 0.5) * 5 * u
    dy = (noise(N, N, 40 * u, seed + 5, 3) - 0.5) * 5 * u
    yy, xx = torch.meshgrid(torch.arange(N, device=dev).float(), torch.arange(N, device=dev).float(), indexing="ij")
    m = F.grid_sample(
        blur(m, 1.3 * u)[None, None],
        torch.stack([(xx + dx) / N * 2 - 1, (yy + dy) / N * 2 - 1], -1)[None],
        align_corners=False,
    )[0, 0]
    m = torch.sigmoid((m - 0.5) * 16)
    n = noise(N, N, 60 * u, seed + 9, 4)
    f = noise(N, N, 6 * u, seed + 11, 2)
    thin = blur(m, 9 * u)
    press = 0.80 + 0.35 * (n - 0.5) + 0.5 * (m - thin).clamp(min=0)
    miss = torch.sigmoid((C.tooth - 0.62 + (n - 0.55) * 0.9 + (f - 0.5) * 0.4) * 14) * 0.75
    C.D = m * press * (1 - miss * 0.8)
    C.T0 = torch.zeros_like(m)
    save(C, key, 0, 0, T=False)


def grooves(C, paths, r):
    """pressed channels: signed profile 0..1 with a flat bed and firm shoulders"""
    m = Image.new("L", (C.W, C.H), 0)
    d = ImageDraw.Draw(m)
    for p in paths:
        q = [(x * C.R, (C.h - y) * C.R) for x, y in p]
        d.line(q, fill=255, width=int(2 * r * C.R), joint="curve")
        [d.ellipse((x - r * C.R, y - r * C.R, x + r * C.R, y + r * C.R), fill=255) for x, y in q]
    C.D = blur(torch.tensor(np.array(m), device=dev).float() / 255, 0.016 * C.R) * 3
    return C


def chan(C, p, r, t0, t1, tone=1.0):  # ink that stays inside a channel
    q = []
    [
        q.extend([(a[0] + (b[0] - a[0]) * k / 6, a[1] + (b[1] - a[1]) * k / 6, r, 0) for k in range(6)])
        for a, b in zip(p[:-1], p[1:])
    ]
    q.append((*p[-1], r, 0))
    C.stroke(q, t0, t1, tone, rough=0.3, streak=0.35)


def rnd(p, c=0.28):  # chamfer corners with a small radius
    out = [p[0]]
    for a, b, d in zip(p[:-2], p[1:-1], p[2:]):
        a, b, d = map(np.array, (a, b, d))
        u = (a - b) / np.linalg.norm(a - b)
        v = (d - b) / np.linalg.norm(d - b)
        s, e = b + u * c, b + v * c
        out += [tuple((1 - t) ** 2 * s + 2 * t * (1 - t) * b + t * t * e) for t in np.linspace(0, 1, 7)]
    return out + [p[-1]]


def field(g, n, box, avoid, centres):
    pts = []
    tries = 0
    while len(pts) < n and tries < 60000:
        tries += 1
        c = centres[g.integers(len(centres))]
        x, y = g.normal(c[0], c[2]), g.normal(c[1], c[2] * 0.8)
        if (
            not (box[0] < x < box[2] and box[1] < y < box[3])
            or any(a[0] < x < a[2] and a[1] < y < a[3] for a in avoid)
            or any(abs(x - p[0]) < 0.62 and abs(y - p[1]) < 0.46 for p in pts)
        ):
            continue
        pts.append((x, y))
    return pts


def wide(only):
    R = 192
    W, H = 16.0, 10.0
    E = 2.6
    new = lambda w=W, h=H, x=0.0: Canvas(w, h, R, P, x)
    r0 = 0.05
    do = lambda k: not only or k in only
    if do("w0"):
        C = new()
        pts, dots = place(1.45, 5.75, 0.00795)
        allp = pts + [
            (14.35, 5.1, 0.05, 0.1),
            (14.9, 4.2, 0.055, 0.1),
            (15.2, 2.85, 0.056, 0.05),
            (15.7, E + 0.004, r0, 0.1),
            (16, E, r0, 0.1),
            (16.4, E, r0, 0.1),
        ]
        f = curve(C.px(pts), 0.6)[1] / curve(C.px(allp), 0.6)[1]
        C.stroke(allp, 0.02, 1, speed=[(0, 0), (f, 0.77), (1, 1)])
        for i, (x, y) in enumerate(dots):
            C.drop(x, y, 0.16, 0.755 + i * 0.015, 0.77 + i * 0.015, squash=(1.55, 0.55))
        save(C.settle(), "w0", 0, 0)
    if do("w1"):
        g = np.random.default_rng(21)
        Q = (9.2, 4.5)
        A = (12.25, 7.75)
        C = new()
        near = [(6.75, 7.3), (9.6, 6.9), (5.75, 5.05), (6.35, 3.75), (7.75, 5.7), (10.25, 3.75), (10.15, 2.45)]
        pts = [
            p
            for p in field(
                g,
                190,
                (6.6, 0.5, 15.7, 9.6),
                [(11.7, 4.7, 15.2, 8.1), (12.3, 2.3, 15.9, 4.8), (5, 1.2, 9.6, 3), (9.9, 1.5, 12.8, 2.6)],
                [(13.6, 8.8, 1.1), (13.8, 1.3, 0.9), (9.6, 8.9, 1.0), (11, 1.0, 0.8), (15.4, 6, 0.7), (6.9, 9.0, 0.5)],
            )
            if math.hypot(p[0] + 0.3 - Q[0], p[1] - 0.2 - Q[1]) > 3.35
        ]
        for i, p in enumerate(pts):
            code(
                C,
                p[0],
                p[1],
                0.55,
                int(g.integers(2, 5)),
                100 + i,
                0.02 + 0.1 * p[0] / 16,
                0.05 + 0.1 * p[0] / 16,
                0.24 + 0.2 * g.random(),
            )
        for i, p in enumerate(near):
            t = 0.33 + 0.05 * math.hypot(p[0] - Q[0], p[1] - Q[1])
            code(C, p[0], p[1], 0.85, 3, 300 + i, t, t + 0.04, 1.0)
        code(C, A[0], A[1], 1.45, 8, 777, 0.60, 0.80, 1.05, wide=1.6)
        C.stroke(
            [
                (-0.4, E, r0, 0.1),
                (0, E, r0, 0.1),
                (0.3, E - 0.004, r0, 0.1),
                (2.4, 2.3, 0.055, 0.15),
                (5.0, 1.75, 0.06, 0.2),
                (7.4, 1.45, 0.065, 0.1),
                (8.8, 1.9, 0.06, 0.05),
                (9.35, 3.1, 0.055, 0.1),
                (Q[0] + 0.02, Q[1] - 0.15, 0.09, 0),
                (Q[0], Q[1], 0.16, 0),
            ],
            0,
            0.24,
        )
        C.drop(*Q, 0.27, 0.235, 0.30, 1.15)
        C.stroke(
            [
                (Q[0] + 0.1, Q[1] + 0.02, 0.07, 0),
                (10.3, 4.72, 0.045, 0.1),
                (11.3, 5.2, 0.04, 0.1),
                (11.78, 6.8, 0.045, 0.1),
                (11.92, 7.8, 0.055, 0),
                (11.99, 7.3, 0.06, 0),
                (11.95, 5.5, 0.05, 0.1),
                (12.05, 4.75, 0.05, 0.1),
                (12.7, 4.5, 0.055, 0.1),
                (13.8, 4.3, 0.06, 0.1),
                (14.7, 3.4, 0.06, 0.15),
                (15.2, 2.75, 0.055, 0.1),
                (15.7, E + 0.004, r0, 0.1),
                (16, E, r0, 0.1),
                (16.4, E, r0, 0.1),
            ],
            0.50,
            1,
            speed=[(0, 0), (0.36, 0.2), (0.52, 0.6), (1, 1)],
        )
        C.settle()
        META["w1near"] = [[round(p[0], 2), round(p[1], 2)] for p in near]
        save(C, "w1", 16, 0)
        C = Canvas(9, 9, 112, P, 16 + Q[0] - 4.5)
        C.wash(4.5, 4.5, 3.35, 0, 1, 0.085, 5, rag=0.15, rim=0.5, mottled=0.35)
        save(C, "w1w", 16 + Q[0] - 4.5, Q[1] - 4.5)
    if do("w2"):
        C = new()
        v = voice(1.9, 14.2, 7.75, 0.95, 5)
        C.stroke(
            [
                (-0.4, E, r0, 0.1),
                (0, E, r0, 0.1),
                (0.3, E - 0.004, r0, 0.1),
                (0.35, 2.9, 0.05, 0.1),
                (0.5, 4.2, 0.05, 0.1),
                (0.62, 6.2, 0.055, 0.15),
                (0.95, 7.5, 0.05, 0.1),
                (1.5, 7.78, 0.04, 0.1),
            ]
            + v
            + [
                (14.9, 7.6, 0.04, 0.1),
                (15.3, 6.9, 0.05, 0.1),
                (14.5, 6.0, 0.05, 0.15),
                (12, 5.95, 0.055, 0.2),
                (9.6, 5.95, 0.06, 0.15),
                (8.75, 5.4, 0.055, 0.1),
                (8.62, 4, 0.055, 0.15),
                (8.7, 1.9, 0.055, 0.15),
                (9.1, 1.15, 0.06, 0.1),
                (11.5, 1.05, 0.06, 0.15),
                (14, 1.55, 0.055, 0.15),
                (15.7, E + 0.004, r0, 0.1),
                (16, E, r0, 0.1),
                (16.4, E, r0, 0.1),
            ],
            0,
            1,
            speed=[(0, 0), (0.08, 0.06), (0.70, 0.52), (0.80, 0.62), (0.88, 0.80), (1, 1)],
        )
        for i, s in enumerate(["Send the recap", "Book the next call", "Update the budget"]):
            y = 4.72 - i * 0.98
            tick(C, 9.12, y + 0.06, 0.72, 0.66 + i * 0.05)
            text(C, s, 9.72, y, 0.92, 0.67 + i * 0.05, 0.72 + i * 0.05)
        save(C.settle(0.8), "w2", 32, 0)
        C = Canvas(5.4, 1.3, R, P, 32 + 9)
        text(C, "Order the chairs", 0.72, 0.4, 0.92, 0.1, 0.8)
        save(C.settle(0.8), "w2x", 41, 1.38)
    A0 = [(-0.1, E), (2.1, E)]
    T1 = rnd([(2.1, E), (2.7, 3.7), (4.4, 3.7)])
    T2 = rnd([(2.1, E), (2.7, 1.5), (7.5, 1.5)])
    T3 = rnd([(4.4, 3.7), (5.0, 2.6), (7.5, 2.6)])
    T4 = rnd([(4.4, 3.7), (5.0, 4.8), (6.3, 4.8)])
    T5 = rnd([(6.3, 4.8), (6.8, 3.9), (8.1, 3.9)])
    T6 = rnd([(6.3, 4.8), (6.8, 5.7), (8.1, 5.7)])
    if do("w3"):
        C = new()
        chan(C, A0 + T1[1:] + T4[1:] + T5[1:], 0.066, 0, 0.36)
        C.drop(8.1, 3.9, 0.19, 0.355, 0.39, 1.1)
        C.stroke(
            [
                (8.15, 3.9, 0.05, 0),
                (8.6, 4.1, 0.05, 0.1),
                (8.95, 5.6, 0.05, 0.1),
                (9.1, 7.6, 0.045, 0.1),
                (9.3, 8.95, 0.05, 0.05),
                (9.35, 8.5, 0.06, 0.05),
                (9.25, 6.9, 0.055, 0.15),
                (9.3, 4.8, 0.055, 0.15),
                (9.25, 2.6, 0.055, 0.15),
                (9.5, 1.1, 0.055, 0.1),
                (10.5, 0.72, 0.05, 0.1),
                (12.8, 0.75, 0.06, 0.15),
                (14.8, 1.6, 0.055, 0.15),
                (15.7, E + 0.004, r0, 0.1),
                (16, E, r0, 0.1),
                (16.4, E, r0, 0.1),
            ],
            0.40,
            1,
            speed=[(0, 0), (0.25, 0.1), (0.6, 0.85), (1, 1)],
        )
        for i, (s, y) in enumerate([("Case report", 8.45), ("Appeal draft", 5.75), ("Evidence", 3.05)]):
            t = 0.46 + i * 0.14
            text(C, s, 9.75, y, 1.0, t, t + 0.05)
            g = np.random.default_rng(50 + i)
            for k in range(4):
                yy = y - 0.54 - k * 0.32
                a = t + 0.05 + k * 0.018
                L = [4.6, 4.9, 4.4, 2.3][k] if i < 2 else [3.2, 3.8, 2.7, 3.4][k]
                x = 9.85
                if i == 2:
                    tick(C, x, yy - 0.07, 0.42, a)
                    x += 0.42
                gap = L * g.uniform(0.3, 0.65)
                w = 0.034
                for p, q in ((0, gap), (gap + 0.16, L)):
                    C.stroke(
                        [
                            (x + p, yy + g.normal(0, 0.012), w * 0.7, 0),
                            (x + (p + q) / 2, yy + g.normal(0, 0.02), w, 0.2),
                            (x + q, yy + g.normal(0, 0.012), w * 0.5, 0.5),
                        ],
                        a + 0.016 * p / L,
                        a + 0.016 * q / L,
                        0.82,
                    )
        save(C.settle(0.8), "w3", 48, 0)
        save(grooves(new(9, 7), [A0, T1, T2, T3, T4, T5, T6], 0.105), "w3e", 48, 0, T=False)
    if do("w4"):
        C = new()
        C.stroke(
            [
                (-0.4, E, r0, 0.1),
                (0, E, r0, 0.1),
                (0.3, E - 0.004, r0, 0.1),
                (1.8, 2.45, 0.06, 0.1),
                (4.2, 2.3, 0.10, 0.1),
                (6.4, 3.0, 0.2, 0.1),
                (8.2, 4.9, 0.33, 0.15),
                (9.9, 7.4, 0.34, 0.3),
                (11.3, 8.55, 0.26, 0.35),
                (12.5, 8.0, 0.30, 0.2),
                (12.3, 6.2, 0.42, 0.15),
                (10.9, 4.3, 0.46, 0.25),
                (9.7, 3.45, 0.34, 0.35),
                (9.0, 3.75, 0.24, 0.3),
                (9.4, 4.75, 0.24, 0.3),
                (11.2, 5.35, 0.32, 0.4),
                (13.2, 5.2, 0.33, 0.65),
                (14.6, 4.2, 0.22, 0.75),
                (15.4, 3.1, 0.10, 0.4),
                (15.7, E + 0.004, r0, 0.1),
                (16, E, r0, 0.1),
                (16.4, E, r0, 0.1),
            ],
            0,
            1,
        )
        save(C.settle(), "w4", 64, 0)
        C = Canvas(7.2, 1.2, R, P, 71.6)
        log(C, 0.15, 0.78, 0.0635, 3, 0, 1)
        save(C.settle(0.4), "w4x", 72.05, 0.62)
    if do("w5"):
        C = new()
        C.stroke(
            [
                (-0.4, E, r0, 0.1),
                (0, E, r0, 0.1),
                (0.3, E - 0.004, r0, 0.1),
                (1.4, 2.5, 0.055, 0.1),
                (2.8, 2.15, 0.08, 0.1),
                (3.9, 1.6, 0.16, 0.2),
                (5.0, 1.15, 0.13, 0.5),
                (6.6, 0.95, 0.07, 0.4),
                (9, 0.9, 0.06, 0.2),
                (12, 1.0, 0.06, 0.2),
                (14.3, 1.7, 0.055, 0.15),
                (15.7, E + 0.004, r0, 0.1),
                (16, E, r0, 0.1),
                (16.4, E, r0, 0.1),
            ],
            0,
            1,
            speed=[(0, 0), (0.3, 0.3), (0.36, 0.6), (1, 1)],
        )
        C.settle()
        C.wash(7.9, 4.6, 1.42, 0.52, 0.86, 0.17, 11, rag=0.17, rim=0.45, mottled=0.6, soft=0.05)
        C.wash(11.0, 6.9, 1.42, 0.52, 0.86, 0.42, 12, rag=0.12, rim=0.6, mottled=0.3)
        C.wash(13.7, 3.9, 1.42, 0.52, 0.86, 1.1, 13, rag=0.16, rim=0.6, mottled=0.7, backrun=0.35)
        save(C, "w5", 80, 0)
    if do("w6"):
        cx, cy, q = 10.7, 5.15, 3.75
        a0 = -math.pi * 0.62
        C = new(9.4, 9.4)
        ring = [
            (
                4.7 + q * (1 + 0.012 * math.sin(3 * a)) * math.cos(a0 - 2 * math.pi * k / 40),
                4.7 + q * 0.985 * math.sin(a0 - 2 * math.pi * k / 40),
                0.10 + 0.30 * math.sin(math.pi * min(1, k / 40 * 1.02)) ** 0.6 * (1.15 - 0.5 * k / 40),
                0.05 + 0.95 * (k / 40) ** 1.5,
            )
            for k in range(41)
            for a in [2 * math.pi * k / 40]
        ]
        C.stroke(ring, 0, 1)
        save(C.settle(), "w6r", 96 + cx - 4.7, cy - 4.7)
        C = new()
        sx, sy = cx + q * math.cos(a0), cy + q * 0.985 * math.sin(a0)
        C.stroke(
            [
                (-0.4, E, r0, 0.1),
                (0, E, r0, 0.1),
                (0.3, E - 0.004, r0, 0.1),
                (2, 2.3, 0.055, 0.1),
                (4.8, 1.65, 0.06, 0.1),
                (7.2, 1.35, 0.07, 0.1),
                (sx, sy, 0.10, 0.05),
            ],
            0,
            0.3,
        )
        C.stroke(
            [
                (sx + 0.1, sy - 0.02, 0.08, 0.1),
                (10.4, 0.95, 0.06, 0.2),
                (12.6, 0.85, 0.055, 0.2),
                (14.4, 1.6, 0.055, 0.15),
                (15.7, E + 0.004, r0, 0.1),
                (16, E, r0, 0.1),
                (16.4, E, r0, 0.1),
            ],
            0.72,
            1,
        )
        C.settle()
        pools(C, (11.35, 5.55), 1.95, (0.36, 0.62), (8.72, 4.2), (0.36, 0.62))
        save(C, "w6", 96, 0)
    if do("w7"):
        C = new()
        C.stroke(
            [
                (-0.4, E, r0, 0.1),
                (0, E, r0, 0.1),
                (0.3, E - 0.004, r0, 0.1),
                (2.2, 2.35, 0.06, 0.1),
                (5, 1.9, 0.08, 0.1),
                (7.2, 1.75, 0.12, 0.15),
                (8.6, 2.0, 0.16, 0.3),
                (9.8, 2.35, 0.14, 0.6),
                (10.9, 2.5, 0.07, 0.95),
                (11.4, 2.52, 0.02, 1),
            ],
            0,
            1,
        )
        save(C.settle(), "w7", 112, 0)


def tall(only):
    R = 128
    W, H = 8.0, 16.0
    m = 0.62
    new = lambda w=W, h=H, x=0.0: Canvas(w, h, R, P, x)
    do = lambda k: not only or k in only
    r0 = 0.045
    IN = [(m, 16.4, r0, 0.1), (m, 15.75, r0, 0.1)]
    OUT = [(m, 5.4, r0, 0.1), (m + 0.02, 3, r0, 0.12), (m, 0.25, r0, 0.1), (m, -0.4, r0, 0.1)]
    if do("t0"):
        s = 0.0071
        k = next(i for i, q in enumerate(NAME) if q[0] == 1062 and q[1] == 380)
        f = lambda q, x, y, x0: (
            x + (q[0] - x0) * s,
            y - (q[1] - 230) * s,
            max(16 * (q[2] / 16) ** 1.28 * 1.13 * s, 0.014),
            min(1, q[3] * 1.25),
        )
        A = [f(q, 0.85, 12.75, 74) for q in NAME[: k - 3]]
        B = [f(q, 2.55, 9.35, 1040) for q in NAME[k:]]
        e = A[-1]
        pts = (
            A
            + [
                (e[0] - 0.1, e[1] - 0.35, 0.03, 0.15),
                (5.6, 10.9, 0.028, 0.2),
                (3.6, 10.2, 0.026, 0.25),
                (2.3, 9.2, 0.028, 0.2),
                (2.15, 8.35, 0.035, 0.1),
                (2.42, 8.0, 0.05, 0.05),
            ]
            + B
        )
        C = new()
        allp = (
            pts
            + [
                (7.35, 8.75, 0.04, 0.1),
                (7.45, 7.9, 0.05, 0.1),
                (6.2, 7.15, 0.055, 0.15),
                (3.6, 6.85, 0.055, 0.15),
                (1.4, 6.5, 0.05, 0.1),
            ]
            + OUT
        )
        q = curve(C.px(pts), 0.6)[1] / curve(C.px(allp), 0.6)[1]
        C.stroke(allp, 0.02, 1, speed=[(0, 0), (q, 0.77), (1, 1)])
        for i, (d, x0, x, y) in enumerate([(DOTS[0], 74, 0.85, 12.75), (DOTS[1], 1040, 2.55, 9.35)]):
            C.drop(
                x + (d[0] - x0) * s,
                y - (d[1] - 230) * s,
                0.15,
                0.755 + i * 0.015,
                0.77 + i * 0.015,
                squash=(1.55, 0.55),
            )
        save(C.settle(), "t0", 0, 0)
    if do("t1"):
        g = np.random.default_rng(12)
        Q = (3.4, 10.5)
        A = (3.55, 15.45)
        C = new()
        near = [(1.45, 12.35), (1.25, 10.75), (1.55, 9.25), (3.05, 8.6), (4.75, 9.15), (5.35, 10.45), (4.95, 11.75)]
        pts = [
            p
            for p in field(
                g,
                70,
                (1.0, 7.5, 7.5, 15.7),
                [(2.7, 12.3, 7.9, 15.9), (0.4, 12.3, 1.2, 16)],
                [(6.8, 9, 0.8), (6.6, 11.6, 0.6), (1.8, 14.6, 0.8), (6.4, 7.9, 0.6), (1.6, 7.9, 0.5)],
            )
            if math.hypot(p[0] + 0.3 - Q[0], p[1] - 0.2 - Q[1]) > 2.85
        ]
        for i, p in enumerate(pts):
            code(C, p[0], p[1], 0.5, int(g.integers(2, 5)), 100 + i, 0.02, 0.10, 0.24 + 0.2 * g.random())
        for i, p in enumerate(near):
            t = 0.33 + 0.05 * math.hypot(p[0] - Q[0], p[1] - Q[1])
            code(C, p[0], p[1], 0.8, 3, 300 + i, t, t + 0.04, 1.0)
        code(C, *A, 1.35, 6, 777, 0.60, 0.80, 1.05, wide=1.7)
        C.stroke(
            IN
            + [
                (m, 14, r0, 0.1),
                (0.72, 12.4, 0.05, 0.1),
                (1.3, 11.65, 0.055, 0.1),
                (2.5, 11.4, 0.05, 0.1),
                (Q[0] - 0.1, Q[1] + 0.2, 0.08, 0),
                (*Q, 0.14, 0),
            ],
            0,
            0.24,
        )
        C.drop(*Q, 0.25, 0.235, 0.30, 1.15)
        C.stroke(
            [
                (Q[0] + 0.1, Q[1] + 0.03, 0.06, 0),
                (4.05, 11.1, 0.04, 0.1),
                (4.1, 12.0, 0.035, 0.1),
                (3.2, 12.6, 0.04, 0.1),
                (3.1, 14.4, 0.045, 0.1),
                (3.2, 15.5, 0.05, 0),
                (3.28, 14.9, 0.055, 0),
                (3.25, 13.2, 0.05, 0.1),
                (3.7, 12.6, 0.05, 0.1),
                (6.0, 12.55, 0.055, 0.15),
                (7.35, 12.2, 0.05, 0.1),
                (7.45, 10, 0.055, 0.15),
                (7.2, 7.9, 0.055, 0.1),
                (5, 7.15, 0.055, 0.15),
                (2, 7.0, 0.05, 0.1),
                (0.8, 6.4, 0.05, 0.1),
            ]
            + OUT,
            0.50,
            1,
            speed=[(0, 0), (0.27, 0.2), (0.38, 0.6), (1, 1)],
        )
        C.settle()
        META["t1near"] = [list(p) for p in near]
        save(C, "t1", 0, -16)
        C = Canvas(7, 7, 80, P)
        C.wash(3.5, 3.5, 2.6, 0, 1, 0.085, 5, rag=0.15, rim=0.5, mottled=0.35)
        save(C, "t1w", Q[0] - 3.5, Q[1] - 3.5 - 16)
    if do("t2"):
        C = new()
        v = voice(1.35, 6.7, 14.45, 0.72, 5)
        C.stroke(
            IN
            + [(0.68, 15.0, 0.045, 0.1), (1.0, 14.5, 0.04, 0.1)]
            + v
            + [
                (7.25, 14.2, 0.045, 0.1),
                (7.1, 13.35, 0.05, 0.1),
                (5, 13.2, 0.055, 0.2),
                (2, 13.15, 0.05, 0.15),
                (1.2, 12.6, 0.05, 0.1),
                (1.12, 10.5, 0.05, 0.15),
                (1.15, 8.4, 0.05, 0.15),
                (0.95, 7.0, 0.05, 0.1),
                (0.66, 6.2, 0.05, 0.1),
            ]
            + OUT,
            0,
            1,
            speed=[(0, 0), (0.06, 0.06), (0.60, 0.52), (0.72, 0.62), (0.80, 0.80), (1, 1)],
        )
        for i, s in enumerate(["Send the recap", "Book the next call", "Update the budget"]):
            y = 11.75 - i * 1.08
            tick(C, 1.5, y + 0.06, 0.78, 0.66 + i * 0.05)
            text(C, s, 2.1, y, 1.02, 0.67 + i * 0.05, 0.72 + i * 0.05)
        save(C.settle(0.8), "t2", 0, -32)
        C = Canvas(5.4, 1.3, R, P)
        text(C, "Order the chairs", 0.5, 0.4, 1.02, 0.1, 0.8)
        save(C.settle(0.8), "t2x", 1.6, -32 + 8.11)
    if do("t3"):
        a = rnd([(m, 15.62), (m, 15.3), (1.3, 14.6), (2.3, 14.6)])
        b = rnd([(2.3, 14.6), (2.95, 15.35), (6.9, 15.35)])
        c = rnd([(2.3, 14.6), (2.95, 13.8), (4.0, 13.8)])
        d = rnd([(4.0, 13.8), (4.65, 14.5), (6.9, 14.5)])
        e = rnd([(4.0, 13.8), (4.65, 13.0), (6.3, 13.0)])
        z = rnd([(m, 15.3), (m, 13.2), (1.2, 12.6), (3.6, 12.6)])
        C = new()
        chan(C, [(m, 16.4)] + a + c[1:] + e[1:], 0.058, 0, 0.36)
        C.drop(6.3, 13, 0.165, 0.355, 0.39, 1.1)
        C.stroke(
            [
                (6.35, 13, 0.045, 0),
                (7.0, 12.8, 0.045, 0.1),
                (7.1, 12.1, 0.05, 0.1),
                (5.8, 11.75, 0.05, 0.15),
                (3, 11.75, 0.05, 0.15),
                (1.45, 11.55, 0.05, 0.1),
                (1.12, 10.7, 0.05, 0.1),
                (1.1, 8.6, 0.05, 0.15),
                (0.95, 7.0, 0.05, 0.1),
                (0.66, 6.2, 0.05, 0.1),
            ]
            + OUT,
            0.40,
            1,
            speed=[(0, 0), (0.40, 0.1), (0.68, 0.85), (1, 1)],
        )
        for i, (s, y) in enumerate([("Case report", 10.8), ("Appeal draft", 9.2), ("Evidence", 7.6)]):
            t = 0.46 + i * 0.14
            text(C, s, 1.55, y, 0.88, t, t + 0.05)
            g = np.random.default_rng(50 + i)
            for k in range(2):
                yy = y - 0.46 - k * 0.29
                q = t + 0.05 + k * 0.03
                L = [5.2, 3.6][k] if i < 2 else [3.2, 3.9][k]
                x = 1.6
                if i == 2:
                    tick(C, x, yy - 0.07, 0.42, q)
                    x += 0.42
                gap = L * g.uniform(0.35, 0.6)
                w = 0.034
                for p, n in ((0, gap), (gap + 0.16, L)):
                    C.stroke(
                        [
                            (x + p, yy, w * 0.7, 0),
                            (x + (p + n) / 2, yy + g.normal(0, 0.02), w, 0.2),
                            (x + n, yy, w * 0.5, 0.5),
                        ],
                        q + 0.03 * p / L,
                        q + 0.03 * n / L,
                        0.82,
                    )
        save(C.settle(0.8), "t3", 0, -48)
        C = Canvas(8, 4.7, R, P)
        save(
            grooves(C, [[(x, y - 11.9) for x, y in p] for p in (a, b, c, d, e, z)], 0.092),
            "t3e",
            0,
            -48 + 11.9,
            T=False,
        )
    if do("t4"):
        C = new()
        C.stroke(
            IN
            + [
                (0.6, 14, 0.05, 0.1),
                (0.66, 11.8, 0.08, 0.1),
                (1.15, 10.0, 0.16, 0.1),
                (2.5, 9.3, 0.27, 0.1),
                (4.1, 10.6, 0.30, 0.2),
                (5.3, 12.9, 0.28, 0.3),
                (5.25, 14.5, 0.22, 0.3),
                (4.3, 14.75, 0.26, 0.2),
                (3.55, 13.3, 0.36, 0.15),
                (3.75, 11.2, 0.38, 0.25),
                (4.9, 9.7, 0.32, 0.4),
                (6.4, 9.35, 0.28, 0.65),
                (7.35, 8.75, 0.15, 0.7),
                (6.6, 8.15, 0.07, 0.3),
                (4, 8.05, 0.055, 0.2),
                (1.6, 7.95, 0.05, 0.15),
                (0.75, 7.2, 0.05, 0.1),
                (0.63, 6.3, 0.045, 0.1),
            ]
            + OUT,
            0,
            1,
            speed=[(0, 0), (0.66, 0.86), (1, 1)],
        )
        save(C.settle(), "t4", 0, -64)
        C = Canvas(6.6, 1.9, R, P)
        log(C, 0.15, 1.6, 0.100, 5, 0, 1, h=0.17)
        save(C.settle(0.4), "t4x", 1.05, -64 + 5.66)
    if do("t5"):
        C = new()
        C.stroke(
            IN
            + [
                (0.64, 15, 0.06, 0.1),
                (0.72, 14.2, 0.14, 0.2),
                (0.74, 13.4, 0.12, 0.5),
                (0.66, 12, 0.06, 0.3),
                (m, 9, r0, 0.15),
            ]
            + OUT,
            0,
            1,
            speed=[(0, 0), (0.16, 0.3), (0.2, 0.6), (1, 1)],
        )
        C.settle()
        C.wash(2.95, 13.7, 1.2, 0.52, 0.86, 0.17, 11, rag=0.17, rim=0.45, mottled=0.6, soft=0.05)
        C.wash(5.75, 11.9, 1.2, 0.52, 0.86, 0.42, 12, rag=0.12, rim=0.6, mottled=0.3)
        C.wash(3.0, 9.6, 1.2, 0.52, 0.86, 1.1, 13, rag=0.16, rim=0.6, mottled=0.7, backrun=0.35)
        save(C, "t5", 0, -80)
    if do("t6"):
        cx, cy, q = 4.35, 11.4, 2.95
        a0 = -math.pi * 0.80
        c = 3.7
        C = new(2 * c, 2 * c)
        ring = [
            (
                c + q * math.cos(a0 - 2 * math.pi * k / 40),
                c + q * 0.985 * math.sin(a0 - 2 * math.pi * k / 40),
                0.08 + 0.24 * math.sin(math.pi * min(1, k / 40 * 1.02)) ** 0.6 * (1.15 - 0.5 * k / 40),
                0.05 + 0.95 * (k / 40) ** 1.5,
            )
            for k in range(41)
        ]
        C.stroke(ring, 0, 1)
        save(C.settle(), "t6r", cx - c, cy - c - 96)
        C = new()
        sx, sy = cx + q * math.cos(a0), cy + q * 0.985 * math.sin(a0)
        C.stroke(
            IN + [(0.6, 13, 0.045, 0.1), (0.66, 10.6, 0.05, 0.1), (1.0, 9.6, 0.06, 0.1), (sx, sy, 0.08, 0.05)], 0, 0.3
        )
        C.stroke(
            [(sx - 0.02, sy - 0.06, 0.06, 0.1), (1.6, 8.6, 0.05, 0.1), (0.95, 7.3, 0.05, 0.15), (0.66, 6.3, 0.045, 0.1)]
            + OUT,
            0.72,
            1,
        )
        C.settle()
        pools(C, (5.0, 11.85), 1.55, (0.36, 0.62), (2.6, 11.65), (0.36, 0.62))
        save(C, "t6", 0, -96)
    if do("t7"):
        C = new()
        C.stroke(
            IN
            + [
                (0.6, 13, 0.05, 0.1),
                (0.66, 10, 0.06, 0.1),
                (1.2, 8.3, 0.09, 0.1),
                (2.8, 7.55, 0.14, 0.2),
                (4.6, 7.5, 0.13, 0.5),
                (6.2, 7.85, 0.08, 0.9),
                (6.9, 8.05, 0.02, 1),
            ],
            0,
            1,
        )
        save(C.settle(), "t7", 0, -112)


def pools(C, a, ra, ta, b, tb):
    """the two pools in true proportion: paint, count what the ink really covers, correct the small one"""

    def cov(x, y, r, sd):
        K = Canvas(C.w, C.h, C.R, P)
        K.wash(x, y, r, 0, 1, 1.25, sd, rag=0.16, rim=0.35, mottled=0.25)
        return float((K.D > 0.35).sum())

    want = 393836 / 29184
    A = cov(*a, ra, 22)
    rb = ra / math.sqrt(want)
    best = (9, rb)
    for _ in range(9):
        q = A / cov(*b, rb, 23)
        best = min(best, (abs(q - want), rb))
        rb *= math.sqrt(q / want)
    rb = best[1]
    print("area ratio painted", round(A / cov(*b, rb, 23), 3), "true", round(want, 3))
    C.wash(*a, ra, *ta, 1.25, 22, rag=0.16, rim=0.35, mottled=0.25)
    C.wash(*b, rb, *tb, 1.25, 23, rag=0.16, rim=0.35, mottled=0.25)


def tile():
    """the paper itself: a fine tile that the ink soaks into, and a smaller one that the page shows"""
    os.makedirs(os.path.dirname(TILE), exist_ok=True)
    torch.save(paper.make(2048).cpu(), TILE)
    image = (paper.make(1024).permute(1, 2, 0).cpu().numpy() * 255).round().astype("uint8")
    Image.fromarray(image).save(f"{OUT}/paper.webp", quality=88, method=6)


def seals():
    seal("seal", ["MOIZ", "ALI"], 3.0, 256, 4)
    seal("mark", ["MA"], 1.0, 256, 6, 0.13)


def main():
    global P
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("part", choices=["all", "paper", "seals", "wide", "tall"], nargs="?", default="all")
    args.add_argument("patches", nargs="*", help="only these patches of wide or tall, for example w4 w4x")
    args = args.parse_args()
    start = time.time()
    os.makedirs(OUT, exist_ok=True)
    if args.part in ("all", "paper") or not os.path.exists(TILE):
        tile()
    P = torch.load(TILE).to(dev)
    if os.path.exists(RECTS):
        with open(RECTS) as f:
            META.update(json.load(f))
    if args.part in ("all", "seals"):
        seals()
    if args.part in ("all", "wide"):
        wide(args.patches)
    if args.part in ("all", "tall"):
        tall(args.patches)
    with open(RECTS, "w", newline="\n") as f:
        f.write("{\n" + ",\n".join(f'  "{k}": {json.dumps(v)}' for k, v in META.items()) + "\n}\n")
    print("done on", dev, "in", round(time.time() - start), "s")


if __name__ == "__main__":
    main()
