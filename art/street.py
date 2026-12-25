"""Draws the Gangseer street, its skies and its clouds as pixel art.

Each street picture is 640 by 156 pixels and repeats sideways. There are four: night and day,
each with everything shut and everything open, so a page can open one shop at a time by copying
that shop from the open picture. The sky is transparent, because clouds move behind the buildings.

Run `python3 art/street.py` from the repository root.
"""

import json
import math
import random
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent
OUT = ROOT.parent / "assets" / "street"


def rgb(color):
    return tuple(int(color[i : i + 2], 16) for i in (1, 3, 5))


WIDTH, HEIGHT = 640, 156
# 4 by 4 Bayer pattern: mixes two colors in dots instead of a smooth blend
BAYER = np.array([[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]]) / 16 + 1 / 32
PALETTES = dict(
    night=dict(
        sky=['#140f26', '#23163a', '#3d1d4b', '#66284f', '#a33d47', '#dd6a3c'],
        far='#2a1838',
        far2='#3b2142',
        farw='#f2a14a',
        steel='#1c1526',
        steell='#4a3550',
        brick=[
            ('#4a1f27', '#6b2c2f', '#82403a', '#30141d'),
            ('#2c2a44', '#3d3b5c', '#525077', '#1c1a30'),
            ('#3f3230', '#5a4742', '#75605a', '#2a201f'),
            ('#22403f', '#2f5753', '#44736c', '#162a2b'),
        ],
        lit='#ffc765',
        litd='#e58f3a',
        dark='#1a1524',
        walk='#6a6272',
        walkl='#8f8695',
        walkd='#474050',
        road='#2a2632',
        roadl='#3a3544',
        roadd='#1d1a24',
        page='#17151d',
        lamp='#ffe7a0',
        line='#c9a23e',
    ),
    day=dict(
        sky=['#1583e0', '#2b9cf0', '#4fb8f7', '#83d3fb', '#b9ebfb', '#ffeeb8'],
        far='#7fb4d6',
        far2='#5f9cc8',
        farw='#cfeaf5',
        steel='#5b5f6b',
        steell='#a5a9b0',
        brick=[
            ('#8d4034', '#b0563f', '#cb7452', '#6b2d2a'),
            ('#5f6f88', '#7b8da5', '#9aabbd', '#46546c'),
            ('#a08872', '#bfa588', '#d8c3a4', '#7c6857'),
            ('#4a7f77', '#639a8d', '#85b8a7', '#35605c'),
        ],
        lit='#cfe3e6',
        litd='#9dbcc6',
        dark='#3c4350',
        walk='#bdb8ae',
        walkl='#d8d4c9',
        walkd='#8f8a83',
        road='#6d6d74',
        roadl='#7f7f86',
        roadd='#5a5a62',
        page='#4b4c55',
        lamp='#e9e6d6',
        line='#e6c04c',
    ),
)
# letters for signs, 5 by 7, a row at a time
LETTERS = {
    'Y': '10001100010101000100001000010000100',
    'J': '00111000100001000010000101001001100',
    'M': '10001110111010110101100011000110001',
    'W': '10001100011000110101101011101110001',
    'G': '01111100001000010011100011000101111',
    'F': '11111100001000011110100001000010000',
    ' ': '0' * 35,
    'A': '01110100011000111111100011000110001',
    'R': '11110100011000111110101001001010001',
    'C': '01111100001000010000100001000001111',
    'D': '11110100011000110001100011000111110',
    'E': '11111100001000011110100001000011111',
    'P': '11110100011000111110100001000010000',
    'I': '11111001000010000100001000010011111',
    'Z': '11111000010001000100010001000011111',
    'O': '01110100011000110001100011000101110',
    'N': '10001110011010110011100011000110001',
    '2': '01110100010000100110010001000011111',
    '4': '00010001100101010010111110001000010',
    'L': '10000100001000010000100001000011111',
    'U': '10001100011000110001100011000101110',
    'S': '01111100001000001110000010000111110',
    'T': '11111001000010000100001000010000100',
    'H': '10001100011000111111100011000110001',
}
# hand-lettered tags for the shutters: three rows of 20 pixels
GRAFFITI = np.array(Image.open(ROOT / 'graffiti.png')) > 0

# filled in while drawing and saved to map.json, so a page knows what it can switch
WINDOWS = []
SKY = {}
SIGNS = []
SHOPS = []


def make(theme, on):
    """The street for one theme ('night' or 'day'), with every shop open (1) or shut (0)."""
    WINDOWS.clear()
    SIGNS.clear()
    SHOPS.clear()
    GROUND = 112
    t = {
        k: (
            [rgb(x) if isinstance(x, str) else tuple(map(rgb, x)) for x in v]
            if isinstance(v, list)
            else rgb(v)
        )
        for k, v in PALETTES[theme].items()
    }
    is_night = theme == 'night'
    a = np.zeros((HEIGHT, WIDTH, 3), np.uint8)
    r = random.Random(4)

    def px(x, y, c):
        x, y = int(x), int(y)
        if 0 <= x < WIDTH and 0 <= y < HEIGHT:
            a[y, x] = c

    def rect(x, y, w, h, c):
        a[max(0, int(y)) : max(0, int(y + h)), max(0, int(x)) : max(0, int(x + w))] = c

    def mix(c, d, f):
        return tuple(int(int(p) + (int(q) - int(p)) * f) for p, q in zip(c, d))

    n = 5
    for y in range(HEIGHT):
        f = min(n - 1e-3, (y / 96) ** 1.1 * n)
        i = int(f)
        for x in range(WIDTH):
            a[y, x] = t['sky'][i + (1 if f - i > BAYER[y % 4, x % 4] else 0)]
    if is_night:
        for _ in range(60):
            px(r.randrange(WIDTH), r.randrange(60), rgb('#8a6a94'))
    SKY[theme] = a.copy()
    blank = a.copy()
    # far skyline
    for c, lo, hi, seed in ((t['far2'], 40, 66, 2), (t['far'], 54, 80, 3)):
        q = random.Random(seed)
        x = 0
        while x < WIDTH:
            w = q.randint(14, 30)
            y = q.randint(lo, hi)
            rect(x, y, w, HEIGHT, c)
            if q.random() < 0.35:
                rect(x + w // 2, y - 9, 1, 9, c)
            if q.random() < 0.3:
                rect(x + 3, y - 4, w - 6, 4, c)
            for yy in range(y + 3, 100, 4):
                for xx in range(x + 2, x + w - 2, 3):
                    if q.random() < (0.22 if is_night else 0.5):
                        px(
                            xx,
                            yy,
                            t['farw'] if q.random() < 0.8 or not is_night else rgb('#7fd6d6'),
                        )
            x += w + q.choice((0, 0, 2, 5))

    def neon(s, x, y, c, sc=1):
        if not on:
            c = mix(c, (26, 16, 36), 0.72)
        w = len(s) * 6 * sc - sc
        if is_night and on:
            for yy in range(y - 9, y + 7 * sc + 9):
                for xx in range(x - 10, x + w + 10):
                    d = max(x - xx, xx - x - w, 0) / 10 + max(y - yy, yy - y - 7 * sc, 0) / 9
                    if (
                        0 <= xx < WIDTH
                        and 0 <= yy < HEIGHT
                        and (1 - d) * 0.5 > BAYER[yy % 4, xx % 4]
                    ):
                        a[yy, xx] = mix(tuple(a[yy, xx]), c, 0.45)
        for k, ch in enumerate(s):
            for b, v in enumerate(LETTERS[ch]):
                if v == '1':
                    X = x + (k * 6 + b % 5) * sc
                    Y = y + (b // 5) * sc
                    rect(X, Y, sc, sc, c)
                    if sc > 1:
                        px(X, Y, mix(c, (255, 255, 255), 0.7))

    GROUND = 112  # ground line of facades

    # a brick building: left edge, width, roof line, brick color, windows per floor
    def building(x, w, top, k, cols, wy0=8, gap=15, ww=8, wh=10, bottom=84, seed=0):
        d, m, l, o = t['brick'][k]
        q = random.Random(x + seed)
        rect(x, top, w, GROUND - top, m)
        for y in range(top, GROUND, 3):
            rect(x, y, w, 1, d)
            for xx in range(x + (y // 3 % 2) * 3, x + w, 6):
                if y + 1 < GROUND:
                    a[y + 1 : min(GROUND, y + 3), max(0, min(WIDTH - 1, xx))] = d
            for _ in range(w // 14):
                xx = q.randrange(x, x + w - 4)
                rect(min(xx, WIDTH), y + 1, 3, 2, q.choice((l, l, d)))
        rect(x, top, 3, GROUND - top, o)
        rect(x + w - 2, top, 2, GROUND - top, l)
        rect(x - 1, top - 4, w + 2, 4, l)
        rect(x - 1, top - 1, w + 2, 1, o)
        rect(x + 1, top, w - 2, 1, o)
        for i in range(cols):
            xx = x + int((i + 0.5) * w / cols) - ww // 2
            for y in range(top + wy0, bottom - wh, gap):
                q2 = q.random()
                WINDOWS.append((xx - 1, y - 1, ww + 2, wh + 2))
                rect(xx - 1, y - 1, ww + 2, wh + 2, o)
                rect(xx, y, ww, wh, t['lit'] if on else t['dark'])
                if on:
                    rect(xx, y + wh // 2, ww, wh - wh // 2, t['litd'])
                rect(xx, y + wh // 2, ww, 1, o)
                rect(xx + ww // 2, y, 1, wh, o)
                rect(xx - 1, y + wh + 1, ww + 2, 1, l)
                if on and is_night and q2 < 0.3:
                    rect(xx + 1, y + 4, 3, wh - 4, o)

    # a fire escape
    def escape(x, top, w):
        for y in range(top + 20, 82, 15):
            rect(x, y, w, 1, t['steell'])
            rect(x, y - 5, w, 1, t['steel'])
            for xx in range(x, x + w, 3):
                rect(xx, y - 5, 1, 5, t['steel'])
            for s in range(13):
                rect(
                    x + 4 + s * (w - 9) / 13,
                    y + 1 + s,
                    2,
                    1,
                    t['steell'],
                )

    def shop(x, w, c, kind, awn='stripe', tint=None, door=0.5):
        """One storefront. Shut: a roller shutter. Open: a lit room with goods that fit the kind of group."""
        d, m, l = rgb(c), mix(rgb(c), (255, 255, 255), 0.15), mix(rgb(c), (255, 255, 255), 0.4)
        K = rgb('#1a1322')
        rect(x, 84, w, GROUND - 84, t['dark'])
        SHOPS.append((x, w))
        L = rgb(tint[0]) if is_night and tint else t['lit']
        LD = rgb(tint[1]) if is_night and tint else t['litd']
        if not on:
            for y in range(86, GROUND):
                rect(x + 3, y, w - 6, 1, t['steell'] if y % 3 else t['steel'])
        else:
            for y in range(90, GROUND - 5):
                for xx in range(x + 3, x + w - 3):
                    px(xx, y, L if (y - 90) / 22 * 0.6 < BAYER[y % 4, xx % 4] else LD)
            X, E = x + 4, x + w - 4
            q = random.Random(x)
            dx = int(x + w * door) - 6

            def free(a, n):
                return a + n <= dx - 1 or a >= dx + 13

            if kind == 'pawn':
                rect(X, 99, w - 8, 1, K)
                for k, a in enumerate(range(X + 1, E - 6, 8)):
                    if not free(a, 6):
                        continue
                    if k % 3 == 0:
                        rect(a, 94, 6, 5, K)
                        rect(a + 1, 95, 4, 3, rgb('#7fd6d6'))
                    elif k % 3 == 1:
                        rect(a + 2, 92, 1, 5, K)
                        rect(a + 1, 96, 3, 3, rgb('#b3343f'))
                    else:
                        rect(a + 1, 95, 4, 4, rgb('#8a6a94'))
                        rect(a + 2, 96, 2, 2, rgb('#ffe25a'))
                    rect(a, 102, 6, 5, rgb(('#5b4636', '#2f6b62', '#6a4aa0')[k % 3]))
                    rect(a, 102, 6, 1, K)
            if kind == 'net':
                for k, a in enumerate(range(X + 1, E - 6, 9)):
                    if free(a, 7):
                        rect(a, 96, 7, 5, K)
                        rect(a + 1, 97, 5, 3, rgb(('#35d4e6', '#7be36a', '#fbf5ea')[k % 3]))
                        rect(a + 3, 101, 1, 2, K)
                        rect(a - 1, 103, 9, 1, K)
                        rect(a + 1, 104, 5, 3, rgb('#33548a'))
            if kind == 'dojo':
                for a, cc in ((X + 2, '#c92a35'), (E - 7, '#c92a35')):
                    rect(a, 91, 5, 11, rgb(cc))
                    [rect(a + 1, 93 + j * 3, 3, 1, rgb('#fbf5ea')) for j in range(3)]
                rect(X + 13, 90, 1, 4, K)
                rect(X + 11, 94, 5, 10, rgb('#7d1626'))
                rect(X + 11, 94, 5, 1, rgb('#f4604d'))
                rect(X + 15, 95, 1, 9, K)
                rect(E - 16, 96, 6, 1, K)
                rect(E - 15, 97, 1, 10, K)
                rect(E - 12, 97, 1, 10, K)
            if kind == 'pizza':
                rect(X, 90, 18, 10, rgb('#7d1626'))
                rect(X + 1, 91, 16, 8, rgb('#fbf5ea'))
                for k in range(3):
                    rect(X + 2, 92 + k * 2, 6 + k * 2, 1, K)
                    rect(X + 13, 92 + k * 2, 2, 1, rgb('#c92a35'))
                for a in range(E - 26, E - 4, 12):
                    rect(a, 102, 8, 1, rgb('#c92a35'))
                    rect(a + 3, 103, 1, 4, K)
                    rect(a + 2, 100, 4, 2, rgb('#ffc21a'))
                rect(E - 16, 90, 1, 3, K)
                rect(E - 18, 93, 5, 2, rgb('#c92a35'))
            if kind == 'arc':
                for i, a in enumerate(range(X + 3, E - 7, 11)):
                    if free(a, 8):
                        rect(a, 93, 8, GROUND - 98, rgb('#241a33'))
                        rect(a, 93, 8, 2, rgb(('#c92a35', '#2d5f8f', '#ffc21a', '#2f6b62')[i % 4]))
                        rect(
                            a + 1,
                            96,
                            6,
                            4,
                            rgb(('#35d4e6', '#ff5f8f', '#7be36a', '#ffd34a')[i % 4]),
                        )
                        rect(a - 1, 102, 10, 2, rgb('#5a3f7a'))
                        px(a + 2, 101, rgb('#f4562f'))
            if kind == 'games':
                for y in (97, 103):
                    a = X
                    while a < E - 2:
                        n = q.choice((2, 3, 3, 4))
                        if free(a, n):
                            rect(
                                a,
                                y - q.choice((4, 5)),
                                n,
                                6,
                                rgb(
                                    q.choice(
                                        (
                                            '#b3343f',
                                            '#2d5f8f',
                                            '#e2a52c',
                                            '#2f7f5f',
                                            '#6a4aa0',
                                            '#fbf5ea',
                                        )
                                    )
                                ),
                            )
                        a += n + (q.random() < 0.3)
                    rect(X, y + 1, w - 8, 1, K)
            if kind == 'lan':
                for y in (94, 101):
                    for k, a in enumerate(range(X + 1, E - 5, 7)):
                        if free(a, 6):
                            rect(a, y, 6, 4, K)
                            rect(a + 1, y + 1, 4, 2, rgb(('#7be36a', '#35d4e6')[(k + y) % 2]))
                            rect(a - 1, y + 5, 8, 1, K)
            if kind == 'import':
                for k, a in enumerate(range(X + 3, E - 6, 10)):
                    rect(a + 2, 90, 1, 2, K)
                    rect(a, 92, 5, 5, rgb(('#c92a35', '#ffc21a', '#1fa7a0')[k % 3]))
                    rect(a + 1, 92, 1, 5, rgb('#fbf5ea'))
                for k, a in enumerate(range(X, E - 7, 9)):
                    if free(a, 8):
                        rect(a, 102, 8, 5, rgb('#8a5a34'))
                        rect(a, 102, 8, 1, K)
                        rect(a + 1, 100, 6, 2, rgb(('#7be36a', '#f4562f', '#ffe25a')[k % 3]))
            for xx in range(x + 3, x + w - 3, 1):
                if xx in (x + 3, x + w - 4):
                    rect(xx, 90, 1, GROUND - 90, t['dark'])
            rect(x + 3, GROUND - 5, w - 6, 5, d)
            rect(x + 3, GROUND - 5, w - 6, 1, l)
            rect(dx, 91, 12, GROUND - 91, t['dark'])
            rect(dx + 2, 93, 8, 11, LD)
            rect(dx + 2, 93, 8, 1, L)
            rect(dx + 8, 105, 2, 1, rgb('#ffe25a'))
        for xx in range(x - 1, x + w + 1):
            for y in range(82, 90):
                if awn == 'stripe':
                    cc = (
                        (m if ((xx - x) // 5) % 2 else rgb('#e9d8c2'))
                        if y < 88
                        else (t['dark'] if (xx - x) % 5 == 4 else d)
                    )
                elif awn == 'solid':
                    cc = (
                        (l if y == 83 else m if y < 86 else d)
                        if y < 89 or (xx - x) % 6 < 4
                        else None
                    )
                elif awn == 'slats':
                    cc = m if (y % 2) else d
                else:
                    cc = K if y in (82, 89) else d
                if cc is not None:
                    px(xx, y, cc)
        rect(x - 1, 82, w + 2, 1, l)

    # a lit signboard above a shop
    def board(s, x, y, c, w, back='#1a1024'):
        n = len(s) * 6 - 1
        a = x + (w - n) // 2
        rect(a - 4, y, n + 8, 11, rgb('#0f0a14'))
        rect(a - 3, y + 1, n + 6, 9, rgb(back))
        neon(s, a, y + 2, rgb(c), 1)
        SIGNS.append((a - 9, y - 4, n + 18, 86 - y - 4))

    # facades, left to right: one storefront for each kind of group
    building(0, 58, 44, 2, 4, bottom=72)
    shop(6, 46, '#2f6b62', 'pawn', 'solid', door=0.8)
    building(58, 66, 56, 1, 4, bottom=74, gap=16)
    shop(64, 54, '#33548a', 'net', 'flat', ('#9fe3e6', '#4fa6b8'), 0.5)
    building(124, 72, 62, 0, 1, bottom=60)
    shop(130, 60, '#8f2a35', 'dojo', 'slats', door=0.5)
    rect(134, 65, 52, 14, rgb('#140f18'))
    rect(135, 66, 50, 12, rgb('#e9d8c2') if not is_night else rgb('#5a4a4c'))
    # alley 196-232
    rect(196, 70, 40, GROUND - 70, t['roadd'] if is_night else t['walkd'])
    for x in range(196, 236):
        for y in range(84, GROUND):
            if (x + y) % 6 == 0 or (x - y) % 6 == 0:
                px(x, y, t['steell'])
    rect(196, 83, 40, 1, t['steell'])
    for x in (196, 215, 235):
        rect(x, 82, 1, GROUND - 82, t['steell'])
    rect(200, 98, 14, 14, rgb('#2f6b4a') if is_night else rgb('#4d9468'))
    rect(199, 96, 16, 2, rgb('#1d4431'))
    rect(202, 101, 10, 1, rgb('#1d4431'))
    building(236, 88, 50, 3, 6, wy0=7, bottom=72)
    shop(242, 76, '#c0562c', 'pizza', 'stripe', door=0.42)
    building(324, 104, 36, 0, 7, wy0=6, bottom=60)
    shop(328, 96, '#4b2a6b', 'arc', 'flat', ('#d9a8ff', '#8a56c4'), 0.5)
    building(428, 64, 54, 2, 4, bottom=72)
    shop(434, 52, '#2d5f8f', 'games', 'stripe', door=0.22)
    building(492, 70, 38, 1, 5, bottom=72, gap=16)
    escape(506, 38, 34)
    shop(498, 58, '#25543a', 'lan', 'slats', ('#a8f0c0', '#3f9a78'), 0.8)
    building(562, 78, 58, 0, 5, bottom=72)
    shop(568, 66, '#a8641f', 'import', 'solid', door=0.5)
    # rooftops
    for x, y in ((40, 44), (470, 54), (610, 58)):
        rect(x, y - 10, 10, 6, t['steell'])
        rect(x, y - 6, 10, 2, t['steel'])
        rect(x + 2, y - 9, 4, 3, t['steel'])
    for x, y in ((66, 56), (330, 36), (556, 38)):
        rect(x, y - 19, 1, 15, t['steell'])
        rect(x - 3, y - 17, 7, 1, t['steell'])
        rect(x - 2, y - 14, 5, 1, t['steell'])
    # rooftop billboard over the dojo
    for x in (136, 160, 185):
        rect(x, 52, 2, 7, t['steel'])
    rect(130, 25, 60, 28, rgb('#140f18'))
    rect(131, 26, 58, 26, rgb('#3a1050'))
    rect(131, 26, 58, 1, rgb('#ff3fc4'))
    rect(131, 51, 58, 1, rgb('#b6f22c'))
    for word, x0, y0, sc, c in (
        ('FIND YOUR', 133, 28, 1, '#fff6fd'),
        ('GANG', 137, 36, 2, '#ff3fc4'),
    ):
        for i, ch in enumerate(word):
            for b, v in enumerate(LETTERS[ch]):
                if v == '1':
                    rect(
                        x0 + i * 6 * sc + b % 5 * sc,
                        y0 + b // 5 * sc,
                        sc,
                        sc,
                        rgb(c if b // 5 < 4 or sc == 1 else '#d81ea0'),
                    )
    # digital clock on the pizza roof: the page draws the numbers
    for x in (260, 299):
        rect(x, 45, 2, 4, t['steel'])
    rect(254, 31, 53, 15, rgb('#0f0a14'))
    rect(255, 32, 51, 13, t['steell'])
    rect(256, 33, 49, 11, rgb('#0c1408'))
    # water tower
    for bx, by in ((100, 52), (536, 34)):
        rect(bx - 7, by - 4, 1, 8, t['steel'])
        rect(bx + 6, by - 4, 1, 8, t['steel'])
        rect(bx, by - 4, 1, 8, t['steel'])
        rect(bx - 8, by - 17, 16, 13, t['brick'][2][0])
        for i in range(-8, 8, 3):
            rect(bx + i, by - 17, 1, 13, t['brick'][2][3])
        rect(bx + 5, by - 17, 2, 13, t['brick'][2][2])
        for i in range(6):
            rect(bx - 9 + i * 1.6, by - 17 - i, 18 - i * 3.2, 1, t['steel'])
    # signs
    rect(337, 62, 76, 19, rgb('#140f18'))
    rect(338, 63, 74, 17, rgb('#241433'))
    neon('ARCADE', 340, 65, rgb('#ff4f9a') if is_night else rgb('#e8447f'), 2)
    SIGNS.append((327, 56, 88, 26))
    rect(417, 50, 11, 46, rgb('#1a1024'))
    for i, ch in enumerate('OPEN'):
        neon(ch, 420, 53 + i * 10, rgb('#35e0e6') if is_night else rgb('#2b98a8'), 1)
    SIGNS.append((409, 49, 27, 48))
    board('PAWN', 6, 71, '#ffc21a', 46)
    board('NET CAFE', 64, 71, '#35e0e6', 54)
    for i, ch in enumerate('DOJO'):
        for b, v in enumerate(LETTERS[ch]):
            if v == '1':
                rect(
                    141 + i * 11 + b % 5,
                    68 + b // 5,
                    1,
                    1,
                    rgb('#a01f2c' if not is_night else '#e0525c'),
                )
    board('PIZZA', 242, 71, '#ff6a3d', 76)
    board('GAMES', 434, 71, '#ffe25a', 52)
    board('LAN 24H', 498, 71, '#7be36a', 58)
    board('IMPORTS', 568, 71, '#ff8fc0', 66)
    # graffiti on shutters
    for gx, gw, c in () if on else ((133, 54, '#ff4f9a'), (437, 46, '#35d4e6'), (9, 40, '#ffc21a')):
        m = GRAFFITI[20 * {133: 0, 437: 1, 9: 2}[gx] :][:20, :gw]
        for y in range(20):
            for x in range(gw):
                if m[y, x]:
                    px(gx + x + 1, 90 + y + 1, rgb('#140f18'))
        for y in range(20):
            for x in range(gw):
                if m[y, x]:
                    px(gx + x, 90 + y, mix(rgb(c), (255, 255, 255), 0.45) if y < 8 else rgb(c))
    # grime, posters, boards
    q = random.Random(12)
    for _ in range(150):
        x = q.randrange(WIDTH)
        y = q.randrange(56, 108)
        k = tuple(a[y, x])
        ln = q.randint(3, 12)
        if (
            y > 80
            and any(X <= x < X + w for X, w in SHOPS)
            or any(X <= x < X + w and Y - ln <= y < Y + h for X, Y, w, h in WINDOWS)
        ):
            continue
        if k in t['sky'] or k in (t['far'], t['far2'], t['lit'], t['litd']):
            continue
        for yy in range(y, min(GROUND, y + ln)):
            if BAYER[yy % 4, x % 4] < 0.6:
                a[yy, x] = mix(tuple(a[yy, x]), (18, 12, 20), 0.38)
    for x, y, c in (
        (189, 88, '#d3cdd4'),
        (192, 97, '#efac22'),
        (232, 90, '#d3cdd4'),
        (322, 90, '#dd4a88'),
        (425, 100, '#efac22'),
        (486, 88, '#d3cdd4'),
        (56, 92, '#dd4a88'),
        (558, 90, '#d3cdd4'),
        (558, 100, '#1fa7a0'),
    ):
        rect(x, y, 6, 8, rgb('#140f18'))
        rect(x, y, 5, 7, mix(rgb(c), (20, 14, 24), 0.25 if is_night else 0.05))
        rect(x + 1, y + 1, 3, 2, rgb('#322d42'))
        rect(x + 1, y + 4, 3, 1, rgb('#322d42'))
        px(x + 4, y + 6, rgb('#140f18'))
    # sidewalk + road
    rect(0, GROUND, WIDTH, 13, t['walk'])
    for y in range(GROUND, GROUND + 13):
        for x in range(WIDTH):
            if (x + (y - GROUND) * 1) % 26 == 0:
                px(x, y, t['walkd'])
            elif (x * 13 + y * 31) % 37 == 0:
                px(x, y, t['walkd'])
            elif (x * 7 + y * 17) % 53 == 0:
                px(x, y, t['walkl'])
    rect(0, GROUND, WIDTH, 1, t['walkd'])
    rect(0, GROUND + 12, WIDTH, 1, t['walkl'])
    rect(0, GROUND + 13, WIDTH, 3, t['walkd'])
    rect(0, GROUND + 16, WIDTH, 1, t['roadd'])
    for y in range(GROUND + 17, HEIGHT):
        for x in range(WIDTH):
            k = (x * 13 + y * 29 + (x * y) % 7) % 29
            c = t['roadl'] if k == 0 else t['roadd'] if k < 3 else t['road']
            a[y, x] = c
    if is_night:  # wet reflections
        for x0, w, c in (
            ()
            if not on
            else (
                (8, 40, '#ffc21a'),
                (66, 50, '#35e0e6'),
                (134, 52, '#ffc765'),
                (262, 36, '#ff6a3d'),
                (340, 73, '#ff4f9a'),
                (414, 14, '#35e0e6'),
                (330, 80, '#7a4aa0'),
                (438, 44, '#ffe25a'),
                (504, 44, '#7be36a'),
                (576, 50, '#ff8fc0'),
            )
        ):
            for y in range(GROUND + 18, HEIGHT - 6):
                for x in range(x0 - 3, x0 + w + 3):
                    k = math.sin(x * 0.9 + y * 2.1) + math.sin(y * 1.7 + x * 0.13)
                    if k > 0.45 and BAYER[y % 4, x % 4] < 0.62 - (y - GROUND - 18) / 60:
                        px(
                            x + int(1.5 * math.sin(y)),
                            y,
                            mix(tuple(a[y, min(WIDTH - 1, x)]), rgb(c), 0.5),
                        )
        for cx in (109, 221, 376, 478, 612):  # light pools on walk
            for y in range(GROUND + 1, GROUND + 12):
                for x in range(cx - 26, cx + 26):
                    if (1 - math.hypot((x - cx) / 26, (y - GROUND) / 12)) * 0.9 > BAYER[
                        y % 4, x % 4
                    ]:
                        px(x, y, mix(tuple(a[y, x]), t['lit'], 0.4))
    for x in range(10, WIDTH, 60):
        rect(x, HEIGHT - 14, 26, 2, t['line']) if x % 120 == 10 else None

    # hydrant, lamp, bags
    # a streetlight with its cone of light
    def lamp(x):
        rect(x, 56, 2, GROUND - 46, t['steel'])
        rect(x + 1, 56, 1, GROUND - 46, t['steell'])
        rect(x - 1, GROUND + 4, 4, 6, t['steel'])
        rect(x - 12, 55, 14, 2, t['steel'])
        rect(x - 14, 56, 8, 3, t['steell'])
        rect(x - 13, 59, 6, 1, t['lamp'])
        if is_night:
            for y in range(60, GROUND + 10):
                s = (y - 60) * 0.36 + 3
                for X in range(int(x - 10 - s), int(x - 10 + s)):
                    if BAYER[y % 4, X % 4] < 0.2 and 0 <= X < WIDTH:
                        a[y, X] = mix(tuple(a[y, X]), t['lamp'], 0.35)

    for x in (232, 489, 120, 637):
        lamp(x)
    rd = rgb('#c92a35')
    for hx in (446, 30):
        rect(hx, 111, 6, 11, rd)
        rect(hx + 4, 111, 2, 11, rgb('#f4604d'))
        rect(hx - 1, 114, 8, 2, rgb('#7d1626'))
        rect(hx + 1, 109, 4, 2, rd)
        rect(hx - 1, 121, 8, 2, rgb('#7d1626'))
    for bx in (150, 158, 214):
        for y in range(8):
            rect(
                bx - 5 + (y < 2) * 3 - (y > 4),
                112 + y + 2,
                10 - (y < 2) * 6 + (y > 4) * 2,
                1,
                rgb('#25202e') if y > 1 else rgb('#4a4258'),
            )
        px(bx + 2, 117, rgb('#6d647c'))
    for x, y in (
        (180, 121),
        (256, 119),
        (405, 122),
        (540, 120),
        (80, 134),
        (470, 136),
        (590, 141),
        (150, 140),
    ):
        rect(x, y, 5, 2, mix(rgb('#d3cdd4'), (20, 14, 24), 0.35 if is_night else 0.1))
        px(x + 5, y + 1, rgb('#6b6575'))
        px(x + 1, y - 1, mix(rgb('#d3cdd4'), (20, 14, 24), 0.2))
    if is_night:  # steam from the grate
        q = random.Random(5)
        rect(300, 126, 16, 2, t['roadd'])
        for _ in range(170):
            y = q.random()
            x = 308 + math.sin(y * 5) * 5 + (q.random() - 0.5) * (6 + y * 26)
            Y = 126 - y * 44
            if BAYER[int(Y) % 4, int(x) % 4] < 0.75 - y * 0.7:
                px(x, Y, mix(tuple(a[int(Y), int(x)]), (230, 215, 230), 0.42))
    same = (a == blank).all(2)
    same[GROUND:] = False
    return Image.fromarray(np.dstack([a, np.where(same, 0, 255).astype(np.uint8)]))


def clouds():
    """Six clouds, each a heap of round puffs with a flat base. White by day; the page darkens them for rain and night."""
    S = Image.new('RGBA', (600, 34))
    x0 = 0
    box = []
    q = random.Random(21)
    for w, h in ((96, 30), (70, 22), (120, 33), (48, 15), (84, 20), (34, 11)):
        m = np.zeros((h, w), bool)
        top = np.zeros((h, w))
        for _ in range(int(w / 5)):
            rr = q.uniform(0.28, 0.55) * h
            cx = q.uniform(rr, w - rr)
            k = 1 - abs(cx / w - 0.5) * 1.5
            cy = h - rr * q.uniform(0.5, 0.9) - k * (h - rr * 2) * q.random()
            for y in range(h):
                for x in range(w):
                    e = ((x - cx) / 1.25) ** 2 + (y - cy) ** 2
                    if e < rr * rr:
                        m[y, x] = True
                        top[y, x] = max(top[y, x], (cy - y) / rr * 0.5 + 0.5 + (cx - x) / rr * 0.12)
        for x in range(w):
            if not m[-3:, x].any():
                m[-3:, x] = False
        o = np.zeros((h, w, 4), np.uint8)
        C = [rgb(c) for c in ('#9cc4e6', '#c9e2f5', '#eef8ff', '#ffffff')]
        for y in range(h):
            for x in range(w):
                if m[y, x]:
                    f = max(0, min(2.99, top[y, x] * 2.6 * (1 - y / h * 0.35) + 0.25))
                    i = int(f)
                    o[y, x] = C[min(3, i + (f - i > BAYER[y % 4, x % 4]))] + (255,)
        S.paste(Image.fromarray(o), (x0, 0))
        box.append((x0, w, h))
        x0 += w + 4
    S.crop((0, 0, x0, 34)).save(OUT / 'clouds.png')
    return box


if __name__ == '__main__':
    OUT.mkdir(parents=True, exist_ok=True)
    for theme in ('night', 'day'):
        for on in (0, 1):
            make(theme, on).save(OUT / f"{theme}-{'open' if on else 'shut'}.png")
        Image.fromarray(SKY[theme]).save(OUT / f'sky-{theme}.png')
    boxes = clouds()
    (OUT / 'map.json').write_text(
        json.dumps(dict(windows=WINDOWS, shops=SHOPS, signs=SIGNS, clouds=boxes)) + '\n'
    )
