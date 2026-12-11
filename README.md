# knitter

A 24-stitch, two-colours-per-row pattern editor that generates punchcards, as SVG ready for a cutting machine.

No build step, no dependencies. ES modules need to be served over HTTP:

```sh
python serve.py
# then open http://localhost:8000
```

(`serve.py` is `python -m http.server` with caching disabled, so the browser never mixes stale and fresh modules after an edit.)

## Layout

- `js/model.js`: the pattern document and pure helpers (rows as 24-bit masks, layer operations, yarn pairs, chunks)
- `js/state.js`: current pattern, undo/redo, localStorage autosave
- `js/layertree.js`: the tree of layers, groups, images and noise, their chains of effects (repeat, mask, dither), and its evaluation into the design
- `js/fields.js`: dragging number fields up and down; a drag (or a slider's) is one undo step
- `js/dither.js`, `js/noise.js`: turning grey values into stitches (Floyd–Steinberg, Bayer, threshold), and seamless Perlin noise
- `js/images.js`: the pictures of image layers, kept in IndexedDB (saved files embed them)
- `js/transforms.js`: design → card rows (double jacquard, column interleave)
- `js/card.js`: physical card geometry (`CARD_SPEC`), layout (labels, loop overlap) and SVG
- `js/view.js`: shared vertical viewport (scroll, zoom)
- `js/editor.js`, `js/gutter.js`, `js/picker.js`, `js/yarns.js`, `js/yarneditor.js`, `js/colorpicker.js`, `js/toolbar.js`, `js/tools.js`, `js/panel.js`, `js/layers.js`, `js/imageview.js`, `js/punchcard.js`, `js/patternpreview.js`, `js/options.js`, `js/resize.js`: UI
- `js/main.js`: wiring and keyboard shortcuts
