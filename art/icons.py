"""Draws the 16 by 16 icons. Each letter is a color and each dot is transparent.

Run `python3 art/icons.py` from the repository root.
"""

from pathlib import Path

from PIL import Image

OUT = Path(__file__).resolve().parent.parent / "assets" / "icons"
SIZE = 16

COLORS = {
    "k": "#1b1433",
    "w": "#fff6e0",
    "r": "#e0505a",
    "R": "#8f2745",
    "b": "#5b8df0",
    "B": "#2f479f",
    "g": "#6fd07a",
    "y": "#ffd35e",
    "Y": "#cc8a30",
    "p": "#ff9bd0",
    "P": "#b84d9f",
    "V": "#573a9a",
    "c": "#8af5e4",
    "C": "#2f9fb0",
    "e": "#c3cadd",
    "E": "#6f7796",
}

ICONS = {
    "all": """
.....kkkkkk.....
...kkyyyyyykk...
..kyywwwwwwyyk..
.kyywyyyyyywyyk.
.kywyykkkkyywyk.
kyywyykyykyywyyk
kywyyykyykyyywyk
kywyyykkkkyyywyk
kywyyykyykyyywyk
kyyyyykyykyyyyyk
kYyyyykkkkyyyyYk
.kYyyyyyyyyyyYk.
.kYYyyyyyyyyYYk.
..kYYYYYYYYYYk..
...kkYYYYYYkk...
.....kkkkkk.....
""",
    "retro": """
................
..kkkkkkkkkkkk..
.keeeeeeeeeeeek.
.kekekekkekekek.
.kekekekkekekek.
.keeeeeeeeeeeek.
.kekkkkkkkkkkek.
.kekrrrrrrrrkek.
.kekryyrryyrkek.
.kekrryyyyrrkek.
.kekrrryyrrrkek.
.kekrrrrrrrrkek.
.kekkkkkkkkkkek.
.kEeeeeeeeeeeEk.
.kEEeeeeeeeeEEk.
..kkkkkkkkkkkk..
""",
    "genre": """
......kkkk......
.....krrppk.....
.....krrrpk.....
.....kRrrrk.....
......kRRk......
.......ek.......
......kek.......
......kek.......
......kek....kk.
.....kEEEk..kyyk
..kkkkkkkkkkkYYk
.kBbbbbbbbbbbkkk
.kBbbbbbbbbbbbk.
.kBBBBBBBBBBBBk.
.kVVVVVVVVVVVVk.
..kkkkkkkkkkkk..
""",
    "regional": """
................
.....kkkkk......
...kkbbggbkk....
..kbbbgggggbk...
.kbbgggggggwbk..
.kbggggggbbwbk..
kbbggggbbbbbbbk.
kbbbggbbbbggbbk.
kbbbbgbbbggggbk.
kBbbbbbbbggggbk.
kBbbgbbbbbggbBk.
.kBggbbbbbgbBk..
.kBBgbbbbbbBBk..
..kBBBbbbBBBk...
...kkBBBBBkk....
.....kkkkk......
""",
    "web-games": """
.kkkkkkkkkkkkkk.
kwwwwwwwwwwwweek
kwkkkkkkkkkkkkek
kwkCCCCCCCCCCkek
kwkCcckkcCCCCkek
kwkCcwwwwcCCCkek
kwkCckwkwcCCCkek
kwkCcwwwwcCCCkek
kwkCCcCcCCCCCkek
kwkCCCCCCCyCCkek
kwkkkkkkkkkkkkek
kweeeeeeeeegerek
.kkkkkkkkkkkkkk.
....kEEEEEEk....
..kkEeeeeeeEkk..
..kkkkkkkkkkkk..
""",
    "audience": """
.....kkkkkk.....
...kkrrrrrrkk...
..krrrkkkkrrrk..
.krpkk....kkprk.
.krrk......krrk.
krrk........krrk
krrk........krrk
kkkkk......kkkkk
kyyykk....kkyyyk
kyyykek..kekyyyk
kYyykek..kekyyYk
kYyykek..kekyyYk
kYyykek..kekyyYk
kYyykk....kkyyYk
kkkkk......kkkkk
................
""",
    "clans": """
................
.kkkk....kkkk...
kBbbbkkkkbbbbk..
kBbbbkwwkbbbbk..
kBbbbbkkbbbbbbk.
kBbbbbbbbbbbbbk.
kBbbkkkkkkkbbbk.
kBbkyyrrryykbbk.
kBbkyrwrwrykbbk.
kBbkyrrrrrykbbk.
kBbkyyrwryykbbk.
kBbbkkkkkkkbbbk.
kkkBbbbbbbbbkkk.
..kBbbbbbbbbk...
..kyyyyyyyyyk...
..kkkkkkkkkkk...
""",
    "lan": """
................
......kkkkkk....
.....kEkkkkEk...
....kEk....kEk..
...kkkkkk...kEk.
..keeeeeek..kEk.
..kewwwwek..kEk.
..keeeeeek..kEk.
.kkkkkkkkkk.kEk.
.kwwwwwwwek.kEk.
.kwkkkkkkek.kEk.
.kwkykykyek.kEk.
.kwkykykyek.kEk.
.kwkkkkkkekkEk..
.keeeeeeeekkk...
.kkkkkkkkkk.....
""",
    "second-hand": """
................
.....kkkk.....p.
.....kwek...p.p.
....kkkkkk.p.p..
....krrrRk..p.p.
...kkkkkkkk...p.
...keeeeeEk.....
...kwpppPEk.....
...kwpwppEk.....
...kwppppEk.....
...kwpppPEk.....
...kwppPPEk.....
...kwpppPEk.....
...keeeeeEk.....
...kEEEEEEk.....
...kkkkkkkk.....
""",
    "pointer": """
................
................
................
................
......kk........
......krk.......
.kkkkkkrrk......
.krrrrrrrrk.....
.kppppprrrrk....
.krrrrrrrrk.....
.kkkkkkrrk......
......krk.......
......kk........
................
................
................
""",
}


def draw(rows):
    icon = Image.new("RGBA", (SIZE, SIZE))
    for y, row in enumerate(rows.split()):
        for x, letter in enumerate(row):
            if letter != ".":
                color = COLORS[letter]
                icon.putpixel((x, y), tuple(int(color[i : i + 2], 16) for i in (1, 3, 5)) + (255,))
    return icon


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    for name, rows in ICONS.items():
        draw(rows).save(OUT / f"{name}.png")
