# Ink line

![A drop of ink is drawn out into the name Moiz Ali. One line then runs through eight scenes on handmade paper and ends at a red seal.](docs/images/scroll.webp)

**One brush line on a long sheet of paper. Scroll, and it draws the story.**

This is a portfolio concept built with Three.js. The page opens on a single drop of ink, which is pulled out into the name. As you scroll, the same line runs on: it becomes a question, a phone call, a set of rules, a loop. Every finished scene gets a small red seal.

It is an alternate design, not my official portfolio.

## The scroll, beat by beat

<table>
  <tr>
    <td width="50%" valign="top"><img src="docs/images/1-name.jpg" alt="Moiz Ali written in one brush stroke on pale handmade paper with a torn upper edge"><br><b>1. The name.</b> One stroke, written when the page opens.</td>
    <td width="50%" valign="top"><img src="docs/images/2-question.jpg" alt="The line ends in a dot inside a grey damp patch. Seven small blocks of brush marks inside it have function names, and the line climbs to one larger block"><br><b>2. A question.</b> The question lands as a dot. The damp spreads to the nearest pieces of code, and the line goes to the one with the answer.</td>
  </tr>
  <tr>
    <td valign="top"><img src="docs/images/3-tasks.jpg" alt="The line trembles like a sound wave, then frames three ticked handwritten tasks and a fourth that has faded"><br><b>3. A task list.</b> The line speaks in two voices, then writes. The task that does not exist fades.</td>
    <td valign="top"><img src="docs/images/4-rules.jpg" alt="Ink runs along one path of a branching channel pressed into the paper, then writes Case report, Appeal draft and Evidence"><br><b>4. Rules first.</b> The channels are pressed into the paper before any ink arrives. Writing starts only at the end of one.</td>
  </tr>
  <tr>
    <td valign="top"><img src="docs/images/5-agents.jpg" alt="A broad looping brush stroke, a small copy of it pressed into the paper without ink, and three rows of short marks"><br><b>5. Practice.</b> The stroke is tried in water, saved as a pressed copy, then made in ink. 274 marks for 274 logs.</td>
    <td valign="top"><img src="docs/images/6-reviews.jpg" alt="Three round pools of ink in light, middle and dark grey, labelled positive, neutral and negative"><br><b>6. Reviews.</b> A spray of drops drifts apart into three pools.</td>
  </tr>
  <tr>
    <td valign="top"><img src="docs/images/7-loop.jpg" alt="A brushed circle around a small pool marked 29,184 and a much larger one marked 393,836"><br><b>7. The loop.</b> The circle keeps redrawing itself. The two pools compare June with November.</td>
    <td valign="top"><img src="docs/images/8-seal.jpg" alt="The line runs dry under a red seal that reads Moiz Ali. The marble stone that printed it lies beside it"><br><b>8. The seal.</b> The line runs dry and the stone comes down.</td>
  </tr>
</table>

### On a phone

Narrow screens get their own sheet, not a crop. It runs downwards instead of sideways, and every scene was painted again for it, with its own camera path.

![Six phone screens side by side: the name, the question, the task list, the looping stroke, the circle with two pools, and the red seal](docs/images/phones.webp)

## Quick start

You need Node 20.19 or newer in the 20 line, or 22.12 and up.

```sh
npm ci
npm run dev
```

For the production build:

```sh
npm run build
npm run preview    # http://127.0.0.1:5196
```

The painted ink is in the repo, so there is nothing else to generate.

## How it works

### The ink is simulated once, offline

[`bake/brush.py`](bake/brush.py) paints with a small ink simulation in PyTorch:

- **The brush** is up to 420 bristles. Each carries its own streaks of ink and starts to skip on the paper's grain as the stroke runs dry.
- **The paper** is a seamless tile of about 40,000 drawn fibres. Ink creeps outwards from each stroke, faster along the fibres, which gives the feathered edge.
- **Washes** spread from one point, with a darker rim where the water stopped.

Every patch of the sheet is saved as two pictures: how much pigment dried at each point, and **when the ink got there**.

### The browser replays it

At runtime a point on the paper only compares its arrival time with the scroll position. Before that moment it is dry paper, just after it is wet, later it is dry ink. Because nothing is simulated, scrolling back plays the same film in reverse.

- **One buffer for all ink.** Pigment, water, pressed relief and red seal paste go into the four channels of one screen-sized buffer.
- **One pass lights it.** It works out the paper's grain, the daylight, the pressed channels and their shadows. Wet ink mirrors a tall window that is never on screen.
- **A lens with focus.** Paper outside the focal plane blurs, so the camera moves read as a photograph.
- **The stone is real 3D.** Its marble is made in the shader, and it throws its shadow on the paper.

The one thing with a clock of its own is the circle in scene 7, which goes on drawing itself.

### The pools are a chart

Scene 7 shows a company database I built growing from 29,184 companies in June 2026 to 393,836 in November 2026. The areas of the two pools should have that same ratio, 13.5 to 1. Ink bleeds unevenly, so the bake paints both pools, counts the pixels each one really covers, corrects the small one and tries again.

## Project structure

```text
index.html            all the text, readable without the scene
src/
  main.js             start-up, render loop, choice of layout, fallbacks
  score.js            timing of the beats, camera keyframes, both layouts
  sheet.js            how every patch of ink answers the scroll
  ink.js              the ink buffer: painted patches, first drop, spray
  stage.js            paper, light, wet reflections, lens
  stamp.js            the marble seal
  scroll.js           damped scroll
  captions.js         captions, and notes that stay beside the ink
  patches.json        where each patch lies, written by the bake
  style.css           type, layout, still version
bake/                 the offline ink simulation (Python)
public/ink/           the painted patches
public/stills/        photographs for the still version
public/licenses/      licences for the page font and Three.js
tools/                checks, performance, README pictures
```

## Scripts

| Command | What it does |
| --- | --- |
| `npm run check` | Compares frames scrolling down and up, desktop and phone, and tests the still versions |
| `npm run contrast` | Measures the captions against the pixels really drawn behind them |
| `npm run perf` | Frame pacing over a full scroll, and the cost of single frames |
| `npm run stills` | Takes the photographs for the still version |
| `npm run media` | Takes the pictures in this README (needs ffmpeg) |

Run `npm run build` first. These scripts open the build in Chromium, which you can install with `npx playwright-core install chromium`. To use your own browser, set `CHROMIUM_PATH`.

### Painting it again

Only needed if you want to change the ink. It uses Python 3.10 or newer with PyTorch, NumPy and Pillow. For a graphics card, install the matching build from [pytorch.org](https://pytorch.org/get-started/locally/) first.

```sh
python -m venv .venv
source .venv/bin/activate         # Windows: .venv\Scripts\activate
pip install -r bake/requirements.txt

python bake/compose.py            # everything
python bake/compose.py wide w4    # one patch of the wide sheet
```

It uses the graphics card if PyTorch can see one, otherwise the processor. On the processor the whole bake took about a minute and a half on the test machine. The random numbers differ between the two, so the fibres and streaks differ a little from the ones in this repo. After changing the ink, build, run `npm run stills`, and build again.

## Performance

Measured in Chromium on Windows, on a desktop with an AMD RX 9070 XT and a 60 Hz screen, over a 7 second scroll down and a 7 second scroll up.

| Viewport | Drawn at | Median frame | Slowest frame | Frames over 20 ms |
| --- | --- | --- | --- | --- |
| 1440 x 900 | 2520 x 1575 | 16.7 ms | 16.9 ms | 0 of 839 |
| 390 x 844 | 682 x 1477 | 16.7 ms | 17.0 ms | 0 of 839 |

16.7 ms is the limit of a 60 Hz screen. One frame on its own takes about 1 ms on that card. The geometry is tiny; nearly all the work is per pixel.

**What this does not show.** That is a fast desktop graphics card. The phone row is a phone-sized window on the same machine. Ordinary laptops, real phones, Safari and Firefox are untested.

The page has one safeguard. Before it appears, it times a few frames and lowers the resolution in up to three steps if they are slow. Resolution never goes above 1.75 times the CSS size.

The painted ink is 1.9 MB for a wide screen and 1.2 MB for a phone. Only the set that fits the window is loaded.

## Accessibility and fallbacks

- **Reduced motion** gets a still page: a photograph of each beat with the same words and normal scrolling.
- **No WebGL 2** gets the same still page, and so does a browser with JavaScript off. Add `?still` to the address to see it.
- **Losing the graphics card** while the page is open switches to the still page too.
- **Contrast**: the lowest measured behind any caption is 11.5 to 1.
- The captions are real HTML, the canvas is hidden from screen readers, links show a clear focus ring, and there is a skip link to the contact details.

One limit: in the animated version only the caption on screen is exposed, so a screen reader meets the text as the page scrolls. The still page has it all at once.

## Credits

Design and code by [Moiz Ali](https://github.com/moizali-devs), built with Claude Code. The paper, ink, seals and marble are generated by the code in this repo. There are no stock pictures or models.

- [Three.js](https://threejs.org), MIT
- [Ysabeau Office](https://github.com/CatharsisFonts/Ysabeau) by The Ysabeau Project Authors, all page text, SIL Open Font License 1.1
- [Hurricane](https://github.com/googlefonts/hurricane) by The Hurricane Project Authors, the handwritten words. The brushed name follows its letterforms. SIL Open Font License 1.1
- [Cinzel](https://github.com/NDISCOVER/Cinzel) by The Cinzel Project Authors, the letters on the seals, SIL Open Font License 1.1
- [PyTorch](https://pytorch.org), [NumPy](https://numpy.org) and [Pillow](https://python-pillow.github.io), used only by the bake

## Licence

The code is [MIT](LICENSE). The three fonts keep their own licence, the SIL Open Font License 1.1. The licence texts for the page font and Three.js are in [`public/licenses`](public/licenses) and ship with the build. Those for the two fonts the bake uses are next to them in [`bake/fonts`](bake/fonts).
