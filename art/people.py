"""Builds the people and vehicle sheets from Kenney's public domain (CC0) sprites in art/kenney.

The people are Kenney's walk cycles with new colors, so that a small cast looks like a crowd.
In people.png each row is a person. The columns are three frames each of facing left, down, up
and right: standing, then two steps. The vehicles are not changed.

Run `python3 art/people.py` from the repository root.
"""

import json
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent
OUT = ROOT.parent / "assets" / "street"
SIZE = 16

# Kenney's colors, and what they become. Every person gets the darker outline.
OUTLINE = {"8d5243": "3b2433", "654140": "22141f"}
BLACK, BROWN, BLOND = ("3a3440", "2a2530"), ("6b4030", "553126"), ("e0b860", "c49a48")
DENIM, DARK, RED = ("46618f", "37507a"), ("4a4658", "3a3646"), ("b3343f", "8f2632")
MUSTARD, PURPLE = ("e2a52c", "c08620"), ("6a4aa0", "553a84")


def recolor(*sources):
    """A helper that swaps two shades of one thing, such as a shirt."""
    return lambda pair: dict(zip(sources, pair))


hair = recolor("dc8652", "c57652")
green_shirt, red_shirt = recolor("42a379", "369069"), recolor("c2504d", "a54240")
grey_shirt = recolor("aaa8bd", "898ca6")
cream_pants, lilac_pants = recolor("d6d4aa", "c5b993"), recolor("a09cca", "7a77a4")


def skin(base, shade, light):
    return {"ffc999": base, "f1b089": shade, "ffc8a1": light, "e29779": shade}


TAN = skin("c98a5e", "b0744c", "d59a6c")
MID = skin("8f5a3c", "77482f", "9c6646")
DEEP = skin("5f3b2c", "4e2f24", "6c4635")

# (which of Kenney's six people, what to recolor)
CAST = [
    (0, {}),
    (0, hair(BLACK) | green_shirt(RED) | cream_pants(DENIM)),
    (0, MID | hair(BLACK) | green_shirt(MUSTARD) | cream_pants(DARK)),
    (0, DEEP | hair(BLACK) | green_shirt(PURPLE) | cream_pants(DENIM)),
    (0, hair(BLOND) | green_shirt(("3c3a48", "2d2b38")) | cream_pants(DENIM)),
    (0, TAN | hair(BROWN) | green_shirt(("2f7f8f", "246673")) | cream_pants(("6f6a5c", "59554a"))),
    (1, {}),
    (1, hair(BLACK) | red_shirt(("d8568a", "b34070")) | lilac_pants(DENIM)),
    (1, MID | hair(BLACK) | red_shirt(MUSTARD) | lilac_pants(DARK)),
    (1, hair(BLOND) | red_shirt(("35354a", "28283a")) | lilac_pants(RED)),
    (1, DEEP | hair(BROWN) | red_shirt(("3f9a78", "327f62"))),
    (2, {}),
    (3, {}),
    (4, grey_shirt(RED)),
    (4, MID | grey_shirt(("4a6fa8", "3a5b8f"))),
    (5, {}),
    (5, TAN | {"ff7143": "35d4e6"}),
]

VEHICLES = (
    "bus taxi police van sedan sedan_blue sedan_vintage rounded_red sports_yellow suv_large suv "
    "truckdelivery vendor ambulance van_large station"
).split()


def rgb(color):
    return tuple(int(color[i : i + 2], 16) for i in (0, 2, 4))


def people():
    tiles = Image.open(ROOT / "kenney" / "rpg-urban-pack.png").convert("RGBA")
    first_column = tiles.width - 4 * SIZE  # the people are the last four columns
    sheet = Image.new("RGBA", (SIZE * 12, SIZE * len(CAST)))
    for row, (person, changes) in enumerate(CAST):
        swap = {rgb(a): rgb(b) for a, b in (OUTLINE | changes).items()}
        for frame in range(3):
            for facing in range(4):
                x, y = first_column + facing * SIZE, (person * 3 + frame) * SIZE
                tile = tiles.crop((x, y, x + SIZE, y + SIZE))
                for px in range(SIZE):
                    for py in range(SIZE):
                        *color, alpha = tile.getpixel((px, py))
                        color = swap.get(tuple(color), tuple(color))
                        tile.putpixel((px, py), color + (255,) if alpha > 127 else (0, 0, 0, 0))
                sheet.paste(tile, ((facing * 3 + frame) * SIZE, row * SIZE))
    return sheet


def vehicles():
    folder = ROOT / "kenney" / "vehicles"
    pictures = {name: Image.open(folder / f"{name}.png").convert("RGBA") for name in VEHICLES}
    pictures["stop"] = Image.open(folder / "sign_blue.png").convert("RGBA")
    sheet = Image.new("RGBA", (sum(p.width + 1 for p in pictures.values()), 32))
    boxes, x = {}, 0
    for name, picture in pictures.items():
        sheet.paste(picture, (x, 0))
        boxes[name] = [x, picture.width, picture.height]
        x += picture.width + 1
    return sheet, boxes


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    people().save(OUT / "people.png")
    sheet, boxes = vehicles()
    sheet.save(OUT / "vehicles.png")
    (OUT / "vehicles.json").write_text(json.dumps(boxes) + "\n")
