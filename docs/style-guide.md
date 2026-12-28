# Style guide

Gangseer looks like a 16-bit arcade game set on a city street. The mood is a little gritty and always friendly: "gang" means your crew, so there are no weapons and no crime.

![The street header at night in the rain, and by day under clouds](images/street.png)

## Principles

1. **The list comes first.** The street sets the mood in the header. Below it, pages are plain panels that are quick to scan.
2. **Pixels stay square.** Show pixel art at two or three times its size, never in between, with `image-rendering: pixelated`.
3. **Pixel lettering is for short text.** Names, numbers, headings and buttons use it. Sentences never do.
4. **Show what is known.** An unknown number takes no room, and is never guessed or shown as zero. The page of a community names what its site doesn't show, in one line below the stats. One without a first reading has a line that says so, in place of all its numbers.
5. **Color never works alone.** Every bar has its number, and every status has its word.

## Logo

The logo wobbles. [`assets/logo-wobble.png`](../assets/logo-wobble.png) holds 12 frames of 372 by 96 pixels in one row, each shown for 83 milliseconds, so one wobble takes about a second. [`assets/logo-wobble.json`](../assets/logo-wobble.json) gives the frame size, count and timing.

[`assets/logo.png`](../assets/logo.png) is the first frame on its own. Show it when motion is off or paused, and anywhere the logo should stay still. It lines up with the animation, so swapping one for the other does not move the lettering.

Show the logo at 372 by 96 pixels, or at a whole multiple of that. On a screen too narrow for it, let it shrink to fit. Do not recolor it, and do not add an outline or a shadow.

## Colors

The site has a night theme and a day theme.

| Use | Name | Night | Day |
| --- | --- | --- | --- |
| Page behind the panels | `--page` | `#17151d` | `#4b4c55` |
| Panel | `--panel` | `#2b2833` | `#e9e8e6` |
| Panel edge, lit side | `--edge-light` | `#5d5869` | `#ffffff` |
| Panel edge, shaded side | `--edge-dark` | `#121017` | `#9a979c` |
| Outline around panels and buttons | `--outline` | `#08070b` | `#1a171f` |
| Fields and icon slots | `--slot` | `#1a181f` | `#d3d1d1` |
| Shell of a tag card | `--shell` | `#47424f` | `#b4b0b9` |
| Text | `--text` | `#fbf5ea` | `#1a171f` |
| Quiet text | `--text-quiet` | `#c8c1d0` | `#4b4753` |
| Main button, with white text | `--action` | `#c92a35` | `#b01f2c` |
| Selected filter, picked tag card | `--selected` | `#5a2030` | `#ffd257` |
| Brick wall | `--brick` | `#4a1f27` | `#9a4636` |
| Joints between the bricks | `--mortar` | `#331419` | `#6f3027` |

These are the same in both themes:

| Use | Color |
| --- | --- |
| Activity bar | `#ffe25a` over `#ffb01f`, on `#7d1626` |
| Street signs, clock and status label | Lime `#b6f22c`, magenta `#ff3fc4` |
| Poster | `#dedbd8`, with `#1a171f` text |
| Keyboard focus | `#35d4e6` ring between two `#140f18` rings |

All text pairs above have a contrast of at least 5 to 1. WCAG 2.2 AA asks for 4.5 to 1. Text that sits directly on the day page background is white.

## Lettering

| Font | Use |
| --- | --- |
| Press Start 2P | Names, numbers, headings and buttons, from 11 to 36 pixels |
| Handjet, then DotGothic16 | Names in scripts that Press Start 2P lacks, at about 1.4 times the size |
| Barlow | Everything people read, at 17 pixels, and never below 15 |
| Noto Sans JP, KR and Arabic | Fallbacks for both |

- Press Start 2P is very wide. Let long names wrap, and test with a 30 character name on a phone.
- Mark every name with its language (`lang`) and wrap it in `<bdi>`, so that right-to-left names sit correctly.
- All of these fonts are on Google Fonts under the SIL Open Font License. Serve them from Gangseer's own site and list them in the [credits](../CREDITS.md).

## Parts

**Panel.** A flat box with a 3 pixel edge, light at the top and left and dark at the bottom and right. It has a 3 pixel outline and a 6 pixel rivet in each corner. No rounded corners and no soft shadows.

**Button.** Built like a panel, at least 44 pixels tall. The edge flips when it is pressed. Use one red main button per page.

**Field.** Built like a panel, with the edge reversed so that it looks sunken. Its label is always visible above it. When something is wrong, the reason sits between the label and the field and starts with "Not sent."

**Activity bar.** A fighting game health bar that shows posts a day. The number of posts and their days sit above it and the time of the last post below it. The scale is logarithmic, so small groups still show a bar. Hide the bar from screen readers, because the number already says it.

**Rank.** On a leaderboard, a sunken box with the rank takes the place of the icon. The number is a link to what the board measures. The first three have the color of a chosen option. The number that the rank goes by is beside it, never a score.

**Weekly chart.** One bar for each of the last eight weeks, in the activity bar's colors, with the number above it. The scale starts at zero. A week that the readings can't show gets a question mark and no bar.

**Stat.** A sunken box with a label, the number, and a line that says where the number came from and how old it is.

**No reading yet.** Before the first reading, "New here. First reading soon." takes the place of the stats, the signals and the status. Reach needs no reading, so it still shows when another community links there. If no visit is planned, or the site turned the crawler away, it says "No readings yet." instead. Never promise a reading that isn't coming.

**Status.** The word, such as "Status: Steady", after a small square lamp: full and lime for growing, full and amber for steady, half full for quiet, and empty for dormant and archived. While no status is known, the line is left out.

**Badge.** A small panel for other sites, 164 by 68 pixels: "Gangseer" in lime, and below it one word with the lamp of its status, or "Listed" without a lamp. It always has the night colors, because it can't know the page around it. The lettering is drawn into the picture at twice its size, so no font is loaded. On the page of a community it sits near the bottom and stays closed until someone opens it.

**Community row.** An icon for its most telling tag, or a coin, then the name, one sentence, the tags, and the language and region. The activity bar sits on the right, or below on a phone.

**Rows or cards.** The switch at the top right of a list shows its communities as rows, which come first, or as game cartridges. A cartridge has the icon and the name on its plate, then the tags, the recent posts and the status. The rest is only in the row. The whole cartridge opens the community's page, except for the tags. Second-hand groups have posters as their cards, and as rows they sit on a plain panel. Leaderboards are always rows, because their order matters. The choice stays on the visitor's device, and without a script there are only rows.

**Search.** The box, its menus and one button share a row above the list, and what is picked works when the button is pressed. Where the row is too narrow, the menus sit side by side below the box. A menu has its own name as the first choice, so it needs no label above it.

**Panel beside a list.** It holds what changes the list at a press, stays on the screen and scrolls by itself. On a wide screen it closes to a strip at the side, and stays that way until it is opened. On a phone it is a bar at the top of the screen that starts closed and opens over the list. The bar says how many of its choices are in use. `sidePanel` in `src/side.ts` makes one.

**Poster.** Second-hand groups appear as paper posters on a brick wall, under the heading "Word on the street". The section always says "Second-hand: we have not seen these groups ourselves." A poster names who mentioned the group and when. It never has a bar, a number or a status.

**Tag.** A flat box in the sunken color with the tag's name, and in the list how many communities it would leave. A picked tag has the selected color and a cross, and pressing it takes the tag off. Tags that few listings have are folded away under a line such as "4 more" at the end of their group. On a listing the tags are smaller, and each starts a list of everything that has it, without the other filters.

**Tag card.** A tag as a game cartridge: a flat shell with a ridged grip on top, a sunken plate with the name, and a row of contacts at the bottom. The facts about the tag sit below the plate, one line each, with the number larger and before its word. Cards in a group have the same lines, zero included, so that they line up. The whole card is one link, and it reads the name first, then the facts. Cards in a row are equally tall, and long names wrap on the plate.

- On hover, the name gets a line under it and the shell gets lighter. The focus ring goes around the whole card.
- A picked card has the selected color and sits in a slot, which hides the contacts and says "Picked".
- Use the card where the tags are what the page is about and there is something to say about each, such as on the Tags page in the review area. Use the plain tag where tags are choices or details beside something else, or where there can be dozens, such as the tags beside the list.
- The waiting finds on the page of a tag are cartridges too. Below the plate are the address, as plain text, and the recommendation. A cartridge that is one link has room for a few short lines and no buttons.
- `tagCard` in `src/tag-card.ts` makes one for a tag, and `cartridge` one with other lines, for a list with the class `cartridges`. The shape is our own and drawn with CSS. Don't make it look like the cartridge of a real console, and don't add a logo.

**Table.** For many short entries that people compare, such as the decisions in the review area. The columns line up, a row is about 70 pixels tall at most, and its button is at the right end. A sign in a dark box tells kinds apart together with the word beside it. On a phone each row becomes a few lines, with the button beside the name.

**Text page.** One panel with lines of at most 42 rem, for pages that people read from top to bottom, such as the one about the crawler.

**Footer.** Plain links in white, directly on the page background, on every page.

**Icon.** 16 by 16 pixels, shown at 32 or 48. They are in [`assets/icons`](../assets/icons).

## The street

The header is a small city that runs on its own. The full behavior is in [#40](https://github.com/andymagill/gangseer/issues/40) and the sound in [#41](https://github.com/andymagill/gangseer/issues/41).

- Each of the eight storefronts stands for a tag, the languages or the second-hand groups. `src/starts.ts` has the list.
- The header is about 350 pixels tall on a laptop. Keep the sky short.
- The clock is part of the city, on the pizza shop's roof. The status label sits at the bottom left, as white text with a dark outline and no box. Pause and sound sit at the bottom right.
- On narrow screens the menu moves below the street, so that it does not cover the clock and the billboard.
- Clicking a storefront follows the page's own link to the same list, so the street never does anything that the links can't. The home page shows the biggest tags, which change, so it also gives the street the address of each storefront.
- The city goes on from page to page during a visit, and with the Back button. The people, vehicles, shops, clouds, raindrops and lit windows stay where they were, and the hour, weather, bus timetable, view, pause button and sound carry over. No time passes in the city between two pages. All of it is kept in the tab's session storage and never sent anywhere. If that is blocked, damaged or from an older version of the site, a new city starts.
- Switching between day and night moves the city to that time. Everyone stays on the street, and the shops open and shut with their shutters once their customers have left. In a paused city they open and shut at once.
- When the window changes size, everyone who still fits stays, and only the new space is filled.
- The header shows a still picture of the street until the moving one is ready, or if it can't run. Between pages, browsers that support view transitions show the last page's header instead, for a second at most. In others, the still picture is of the city's time of day.
- New characters come from an established sprite artist, with a license that allows reuse. Do not draw them for the project.

### Files

| File in `assets/street` | What it is |
| --- | --- |
| `night-shut`, `night-open`, `day-shut`, `day-open` | The street, 640 by 156 pixels, repeating sideways. The sky is transparent. |
| `sky-night`, `sky-day` | The sky behind it |
| `clouds` | Six white clouds. Darken them for rain and night. |
| `people` | One person per row. Three frames each of facing left, down, up and right. |
| `vehicles`, `vehicles.json` | Vehicles facing right, with the left edge, width and height of each |
| `map.json` | Where the windows, shops, signs and clouds are |

To open one shop, draw the shut street and copy that shop's part of the open street over it.

The code is in `src/street`:

| File | What it does |
| --- | --- |
| `shops.ts` | Opening hours, doors and signs |
| `city.ts` | Moves the people, vehicles, shops and weather. It draws nothing, so the tests can run it. |
| `saved.ts`, `checks.ts` | Keep the city for the next page, and check what an earlier page has left |
| `scenery.ts` | Places the clouds, raindrops and lit windows |
| `painter.ts`, `clock.ts` | Draw the city on a canvas |
| `hearing.ts` | Decides when the street may be heard, and how loud and how far left or right. The tests can run it too. |
| `sound.ts` | Makes the sound with Web Audio |
| `main.ts` | Starts the city in the page and handles the pause and sound buttons, dragging and clicks |

To change the art, edit a script and run it again. The scripts need Python 3.9 or later with Pillow and NumPy:

```sh
pip install pillow numpy
python3 art/street.py
python3 art/people.py
python3 art/icons.py
```

The rain loop needs ffmpeg too, and the recording it is made from: `python3 art/rain.py light-rain-ambience.wav`.

## Motion and sound

- Nothing moves for people who ask their device for less motion, until they press play. The city only remembers a choice that the visitor made, so a later change on the device counts on the next page.
- Pause stops all movement and sound.
- Sound is off on every visit until someone turns it on. One press turns it on and one press turns it off.
- Sound goes on when the visitor follows a link to the next page, unless the browser asks for a new press. Coming back to the site after more than a minute counts as a new visit.
- The sound button shows waves and "Turn the sound off" only when the city can be heard. It shows a cross and "Turn the sound on" otherwise. While the city is paused the button can't be pressed, and it is hidden in browsers that can't make the sound.
- Sound also stops when the street is scrolled away or the tab is hidden. It fades out over a few seconds after scrolling, and at once in every other case.
- Sound is quiet background: vehicles, a horn now and then, shop bells, shutters, bus doors, rain and the arcade. Everything fades in and out, and a limiter holds back the loudest moments. A sound comes from where it happens on the screen.
- Sound never says anything that the page doesn't also show or write.
- The rain is a recording, `assets/street/rain.mp3`, which `art/rain.py` turned into an endless loop. It is only downloaded once the sound is on and it rains. The browser makes all other sounds from noise and simple tones. List every recording in the [credits](../CREDITS.md).
- Nothing flashes more than three times a second. There is no lightning.

## Words

Write plainly and keep the street talk to a few set phrases: "Find your gang" and "Word on the street". Buttons, errors and explanations use everyday words.
