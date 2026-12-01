# Visual system

What the Home redesign established and the app-wide polish pass extended
across Bible, Learn, Devotions, Help Me, Saved and Settings. Small on
purpose: this records what already exists in `index.html`, it does not
propose a second system.

PRODUCT-DESIGN.md remains the product's own rules. This is the visual layer
under them.

## The one rule everything else serves

**Scripture is the largest, highest-contrast thing on any screen it appears
on, and nothing is painted over it.** Decoration goes behind an opaque surface
or below the content, never across the words. A contract holds this for Home
(CONTRACT 56); a later pass should extend the same assertions rather than
write new ones.

## Headers

Four patterns, and no screen invents a fifth. They are defined and described
together above `.app-header` in the stylesheet. Each lands its first content
16px below its own bar, measured at 390px, so moving between screens does not
move the content.

| Pattern | Where | Shape |
|---|---|---|
| Primary tab | the five tabs | 60px, no rule, **names the screen** |
| Detail | most overlay pages | 61px, back, centred 17px title, spacer |
| Reader | the Bible reader | the same bar, 20px title, edition in the third slot |
| Utility sheet | decisions, short forms | no bar; the sheet’s own `h2` titles it |

**The primary-tab header names the screen.** It used to show the product name
on all five tabs, which answers a question nobody has after the first launch
and leaves four screens with no title at all — so each had improvised its own
opening, and Help Me started 24px lower than Bible. Today keeps the product
name because Today is the front door (rule 54, CONTRACT 46). The other four
read the label off their own tab, so those five words have one owner.

A screen that cannot find its name shows the product rather than an empty bar.

## Tokens added

| Token | What it is for |
|---|---|
| `--mark-ink` | The logo silhouette as a watermark. Light on dark, dark on light, both at six to eight per cent. |
| `--mark-light` | The column of light out of the mark, warmer and slightly stronger than the ink. |
| `--stage-wash` | A radial warmth behind the top of a page. A gradient, not an image: one paint, no asset, any width. |
| `--measure-read` | The longest a line of reading gets, anywhere. Scripture on Today and Scripture in the reader are the same words at the same size, and were running to different line lengths because only one of them capped. |

Each is redefined in the light theme. A surface that needs atmosphere uses
these; it does not invent a new alpha.

## Components

**`.continue-row`** — the way this app offers to resume something. Glyph,
title, one line of quiet meta, chevron. 56px minimum, `:active` dims. It is a
row and not a card on purpose: a card competes with the content above it, and
resuming is always secondary to the thing you came to the screen for.

Use it wherever a surface offers to pick something back up. Do not add a
progress bar, a percentage or a count of days to it — see below.

**`.today-art`** — the mark behind the Scripture. Absolute, **pinned to both
edges of its stage**, masked so it emerges rather than being cut out,
`pointer-events: none` and `aria-hidden`.

Pinned to both edges is the whole of it: it was once 152% wide and centred
with a negative translate, which put the page 77px wider than a 390px phone
and made it scroll sideways. The mark keeps its size by being **cropped** —
the svg shows the middle 658 of its 1000-unit viewBox — not by overhanging.
Because the mask is a percentage of the box, shrinking the box shrinks the
fade with it, so the mark still reaches zero before the crop.

Any screen that wants the same treatment copies this structure. Nothing
decorative is ever given a width its container cannot hold.

**`.release`** — an entry in a list of releases. A hairline between entries,
none after the last. What’s New was seven bordered panels around content its
own version numbers already separated; the boxes added nothing a reader could
use. Reach for this shape whenever a screen is a log: a label, a heading, a
summary, lists. Not a card each.

## Motion

Two animations outside the overlay engine: a fourteen-second opacity breath
on Home’s light column, and a 200ms arrival on a tab change.

**The tab arrival** is hung on `.view.active` — the class `switchTab()` adds
and nothing else touches. `renderAll()` rewrites what is *inside* a view
without touching the view, so saving a verse or importing a backup does not
replay it.

**It carries no fill mode, deliberately.** Written with `both` it held the
from-state until it ran, and an animation does not run while its tab is in
the background: measured 2.5s after a load in a backgrounded tab, the whole
of Today sat at `opacity: 0` under a working tab bar. Without a fill, the
un-animated state is the view’s own. Never give an entrance a fill mode on
anything a reader has to be able to see.

- **Opacity only.** A transform or a layout property here would cost a frame
  budget this app has no reason to spend.
- **No compositing hint.** The browser promotes an opacity animation on its
  own; asking by hand pins the memory for ever, and a contract in the reader
  already forbids it across the whole stylesheet.
- **Reduced motion is already handled globally.** `@media
  (prefers-reduced-motion: reduce)` switches off every animation and
  transition in one rule. Never add a second, local mechanism.
- **Off-tab costs nothing.** Inactive views are `display: none`, so an
  animation on another tab composites nothing at all.

## Density

Home's order is fixed and worth copying: **the thing itself, its actions, its
context, then anything about carrying on.** Continuation is last because it is
about a different day.

- At most two continuation rows. Three is a dashboard.
- Nothing is shown for a reader with no history. An empty section is the
  honest state, not a prompt to go and make one.

## What this system refuses

No streaks, no percentages, no day counts, no fabricated recommendations, no
badges, no progress rings. Not a style preference — a product one, and
CONTRACT 56 asserts that no continuation row claims progress the data cannot
support.

## Measurements that must agree

`--tabbar-h` is what `body` reserves at the foot of every screen, so the bar
has to actually be that tall — it measured 55px against a token of 58, which
made the clearance a guess that happened to be generous. `.tab-btn` derives
its height from the token now. A contract checks both the derivation and that
the result still clears the 44px floor; a literal token match would have
passed a `--tabbar-h` of 30px.

## The Bible object

The Bible tab is an explorer built around one dimensional book: closed on
arrival, opened by the reader, falling open at their own last location,
turning between books, and coming forward into the Scripture reader.

**The reader opens it.** Until v1.15.1 the book opened itself on arrival,
which meant the closed object — the best frame in the whole piece, and the
one the geometry was modelled as — existed only in a screenshot. It also
played the app's signature animation at somebody who had not asked for it
and could not replay it. The opening now has exactly one cause and it is a
finger on the book. Everything a reader came for is on the screen while the
book is still shut: the reading action, the book list, the chapter, the
edition and Go to passage. Nobody waits for an animation to reach
Scripture.

### Why CSS 3D, and not a renderer

Four approaches were weighed and one was prototyped before any of it was
integrated (`AUDIT → UNDERSTAND → IMPLEMENT`; the prototype is not kept).

| Approach | Why not |
|---|---|
| **Three.js, bundled** | ~600 KB on a 1.3 MB single file, for an object that is a dozen flat planes and never needs a light model. Hard rule 8: no new dependency without being asked. |
| **Hand-written WebGL** | A canvas, a render loop and a context to lose on backgrounding, to draw what six gradients already draw. |
| **SVG with CSS transforms** | Good for the cross and the page edges, but an SVG cannot give separate faces real depth; the spine and the page block would be drawn, not placed. |
| **CSS 3D transforms** | Chosen. |

The object is one `preserve-3d` tree. Everything material — leather, gilt,
paper, the gold of the cross — is a gradient, which means:

- **no asset**, so it works offline for the same reason the rest of the app
  does: there is nothing to go and get;
- **no runtime**, so nothing has to be initialised, kept alive or torn down;
- **no loop**, so the tab costs nothing while a reader is looking at it.
  `document.getAnimations()` is empty at rest in all ten tested
  configurations, and a contract forbids `infinite` anywhere in the
  object's stylesheet.

### It is modelled as a bound book

The first version was technically three-dimensional and still read as
assembled rectangles. Three things changed that, and all three are
structural rather than decorative.

**1. Each cover is a board with thickness.** Five planes, not one: the
leather outside, the liner inside, and the three edges visible at this
angle. A cover with no thickness ends in a hairline, and a hairline is the
clearest tell that something was built out of divs.

**2. The text block is inset from the covers by the square (`--sq`) at
head, tail and fore-edge**, the way a bound book overhangs its pages. This
is also what rescues the OPEN spread: once the cover is lying flat the only
leather still in view is the rim around the paper, and without a square
there is no rim and the book stops being a book.

**3. Every plane is placed by the same two rules**, so no face is ever half
a thickness outside the volume it belongs to:

```
a face at constant x:   translateZ(<near z>) rotateY(±90deg)
a face at constant y:   translateZ(<near z>) rotateX(±90deg)
```

The first version wrote `rotateY(90deg) translateX(var(--d))` instead,
which rotates about the element's own edge and *then* slides the result a
whole depth along z. The fore-edge of the page block sat half a thickness
behind the block, a slot of background showed between the cover and the
pages, and the book read as two objects that happened to be near each
other. CONTRACT 59 refuses any transform that turns before it has moved.

### One plane for the spread

A step across the gutter is the first thing that reads as wrong, because
the gutter is the most looked-at line in the composition. Both pages are
placed by one token, `--pz`, which is the **mid-plane of the closed
volume**: a book open in the middle has half its block under each page, so
both page surfaces come to rest there. Anything in front of it lifts the
paper above the boards and the covers stop overhanging the pages.

The left page is the right page **turned over** — hinged at the spine,
rotated 180°, showing its back face. The gutter shading and the rounded
fore-edge corners mirror with it, so one rule describes both halves.

It is deliberately *not* a child of the cover, which an earlier version
tried on the reasoning that a child cannot z-fight with the surface it lies
on. That is true and it is the wrong trade: a page parented to a board goes
wherever the board goes, so levelling the two covers dropped the left page
half a book with them. A leaf and a board are different things that happen
to travel together — the leaf leaves forty milliseconds after the board,
because a leaf lying under a board has nothing holding it down once the
board has gone.

The cover's own turn is written `rotateY()` **then** `translateZ()`, which
pushes the board out to the front of the volume first and swings it about
the spine itself. At 180° it comes to rest exactly level with the back
board, the way two covers of an open book both lie on the table. Written
the other way round the axis is half a thickness in front of the spine and
the leather rim is twice as wide on the left of the spread as on the right.

### Lighting

One light, upper left and slightly in front, and every face is shaded for
it: the head of the block is the brightest paper, the fore-edge is turned
away from it, the tail is darkest. Get that order wrong — as the first
version did, with all three the same cream — and the page block reads as a
slab that glows.

The grain is two ring systems struck from different centres plus one
shallow directional pass. Two crossed *linear* gradients, at whatever
angles, always resolve into a visible weave; at any magnification the first
version looked like screen door.

The cross is one `clip-path` shape, not two bars. Two overlapping
rectangles each carry their own bevel and their own rounded ends and the
join shows. Under it is the same shape in shadow, offset — leather pressed
down around a stamp. It is painted into the cover's own surface, so it
turns with the cover and goes out of sight as that surface passes edge-on.

### The opening, in order

Press → the cover swings about the spine → the paper is already under it →
the leaf comes over → the book settles, flattens and moves down → the
gutter closes → the name of the book and its two arrows arrive. Measured
over three runs in an unthrottled browser, the last thing to move stops at
**656–661ms**.

It used to run for 970ms and hold the title back until 520 and the actions
until 640. Nothing was *blocked* — opacity does not stop a tap — but for
two thirds of a second there was no visible way to read, which is the same
thing to the person holding the phone. A contract fails if the last arrival
moves past 500ms. The reading action is no longer in that sequence at all:
it is on the screen before the book is touched.

**The paper does not wait.** The right-hand page used to fade in 210ms
after the cover started to move, so for the first third of a second the
book was an empty box with a lid coming off it. Nobody saw that while the
book opened by itself at the edge of a tab change; everybody sees it the
moment a reader taps and watches. It is simply painted now — it sits on the
mid-plane of the closed volume, a square inside the boards on every side,
and the front cover is in front of it in 3D and above it in paint order, so
a shut book shows no part of it. The LEFT page appears exactly as it begins
to turn and not before: at rest it is the same plane in the same place as
the right one, and two opaque coplanar surfaces is a z-fight rather than a
leaf.

**No timer opens the book.** `bxOpenBook()` adds classes and nothing else.
`renderBibleHome()` runs again whenever the reader closes and whenever an
index arrives, so a timer started there is a timer started per repaint — an
early version left thirty-one of them live under the stress contract. The
beat before the cover swings is a CSS `transition-delay`; the title and the
arrows arrive on a keyframe delay hung on a class that is only set when the
introduction is owed.

**`bxSettleScene()` reads the flag and never clears it.** `enterBible()`
paints this screen twice — once from whatever is cached, once when the
edition index lands — so a settle that consumed the flag left the second
paint believing the book had already been opened, and the book opened
itself about a second after the reader arrived. Only `bxOpenBook()` and
`closeBibleReader()` clear it: somebody who has just been reading Scripture
has opened the Bible by any definition that matters, and making them open
it again on the way out of every chapter is a toll on the way back to
reading.

### The book is the control

A real `<button>`, sized to the object from the same tokens the object is
sized from, laid over inert artwork that stays out of the accessibility
tree. It is in the tab order, it answers Enter and Space with no key
handler of this screen's own, and its name changes with the scene — *Open
the Bible* while shut, *Read John 3* once open. One name across both scenes
is a name that is wrong in one of them.

Those tokens are declared on `.bx-field`, one level above both, because two
things in there have to be exactly the same size: the drawn book and the
button a reader presses. Sized from the stage and typed again on the
button, the target was right at the width it was written at and wrong at
every other.

**The press is `:active`.** `.bx-opener:active ~ .ncb-stage` scales the
whole object, shadow and all. A pressed state held by JavaScript survives a
pointer the page never hears go up; this one is released by the browser. It
is also why the button is written *before* the artwork in the markup even
though it paints over it — `~` only reaches forwards.

**A gesture is not a tap.** The moment a finger passes the slop in any
direction, `bxTapBlocked` is set and the click that ends the gesture is
spent on it. Without that, a swipe between books ends with a click on the
button over the paper and drops the reader into a chapter they were only
browsing past. A second tap inside 420ms of an opening is ignored for the
same reason in the other direction: two taps in quick succession are one
decision arriving twice, not somebody who has looked at the page and chosen
to read it. It is a comparison against the moment the book opened, not a
timer — there is nothing to cancel if the reader walks away inside it.

### A leaf bends

A page turning on a door hinge is a board. The turning leaf is cut in two
down its middle and the outer half is hinged on the inner one, so the sheet
gives as it comes over. Under a finger the bend is written every move —
`--bend`, a plain number from 0 to 1, peaking halfway through a turn where
a real page is most bent. The stylesheet decides what that number is worth
in degrees, so there is one place to change the bend and it is beside the
thing that bends; the gesture still writes an angle and a number and never
a pixel of geometry.

A turn nobody dragged — an arrow, or the rest of a committed flick — runs a
keyframe on the outer half instead. A transition on `--bend` would have
been neater and does not work: an unregistered custom property does not
interpolate, and registering one to animate fifteen degrees puts a feature
query between a reader and a page turn.

### Paper is not a rectangle

Drawing a page as one is the clearest tell in the whole object: two flat
panels meeting at a line. `--sheet` is the silhouette of a single leaf,
shared by the top sheet, the leaves under it and the turning leaf, so every
piece of paper in the book is cut the same. Three things happen in it: the
paper is pulled into the gutter at the spine, it crests about 40% out, and
it rolls off at the fore-edge into a wide corner. The left page is the
right one turned over, so the whole curve mirrors with it and the spread is
symmetrical without a second shape.

The sheet and the leaves under it are separate elements because a
`clip-path` clips an element's own `box-shadow` away with it — the stack of
leaves used to BE six offset shadows on the page, and the moment the page
was cut to the shape of a leaf every one of them was cut away too.

### Browsing is not reading

The real risk in this feature is not the artwork. It is that moving
*through* Scripture starts to look like moving through it. `bxIndex` and
`bxChapter` are presentation state: never persisted, never written to the
reading position, never a read session. `openBibleAt()` remains the only
path that records anything — CONTRACT 58 turns through nine books, jumps to
the far end and opens a chapter grid, and asserts that nothing was
recorded; thirty real touch swipes in the browser leave `readBibleLast()`
exactly as it was.

### Animation is presentation

No canonical state is derived from an animation finishing. The scene is
`open` the moment the class is applied, not when the transition ends, which
also lets a reader take hold of the book while it is still opening.

Three timers remain, all per-interaction and all cleared by `bxLeave()`
when the tab is left. The only one that could be noticed is the 210ms morph
into the reader, and it checks it is still wanted before it opens anything:
walking to another tab mid-morph must not drop a chapter over wherever the
reader went.

The morph spends those 210ms asking for the chapter. `loadBibleBook()`
de-duplicates itself, so warming the book as the movement starts costs
nothing and the reader usually has its text by the time it opens. It is
only a head start: nothing waits on it, and a book that has not arrived
still opens on the honest loading state it always did.

### Where the arrows live

With the title they change, not over the stage. Laid across the artwork
they covered the fore-edge of the open spread at every width, and a reader
had to work out whether they were part of the picture. The head is a
three-column grid — target, title, target — so they make room rather than
overlap.

The book's name travels with the finger during a drag, an eighth of the
distance, and arrives from the side the turn came from. Every way out of a
gesture gives the title back: commit, cancel, abandon, and leaving the tab.

### What the explorer refuses

No list of books, no table of chapter counts, no canonical order of its own.
Everything about what exists comes from the edition's own index — WEB
Classic ships 81 books and the Berean 66, so a hardcoded 66 would be wrong
in both directions. Revelation does not wrap round to Genesis. A remembered
book the current edition does not ship falls back to its first book without
destroying the remembered position, because another edition can still show
it. A chapter past the end of this edition's copy of a book is clamped to
one that exists — editions number differently (rule 51).

### Reduced motion

A different screen, not a faster one: the book is simply open, the title is
simply there, and a book change is a state swap. `bxMaybeOpen`, `bxGo` and
`bxRead` each have a path that does not animate, and the stylesheet stops
the object mid-build rather than leaving it part-way through a transition
that will never run.

### Measuring the motion

The in-app browser pane throttles `requestAnimationFrame` to about 2fps
when it is hidden, which makes every number taken from it a fiction. Motion
is measured instead in headless Edge launched with background throttling
and renderer backgrounding disabled, driven over the DevTools Protocol with
no dependency installed (Node 24 has a global `WebSocket`). Recordings come
from `Page.startScreencast` with the frames' own timestamps, encoded by
ffmpeg.

Two things to know if you do this again: headless serves a screencast frame
on a **main-thread commit**, and it stops serving them about a quarter of a
second after a **tab change** — so the opening is recorded by replaying it
in place rather than by switching to the tab. The CSS exercised is
identical; only the way in is the harness's.

## The logo

`scripts/icons.js` is the only place the mark is drawn. It emits the icons,
the vector masters, and now the Home silhouette, which it writes into
`index.html` between `HOME-MARK-BEGIN` and `HOME-MARK-END`.

Never hand-edit that region and never paste the paths anywhere else. `npm run
icons` rewrites it; `npm run icons verify` fails if the watermark and the app
icon have stopped being the same drawing.
