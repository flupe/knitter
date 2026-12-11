// Vertical viewport shared by the gutter and the grid.
//
// The bottom of row 0 sits at the vertical middle of the board when `scroll`
// is 0; scrolling only goes up, indefinitely.

import { clamp } from './util.js'

const MIN_CELL = 8
const MAX_CELL = 48

// Stitch height / width. A typical gauge is around 20 stitches × 28 rows.
export const ROW_RATIO = 20 / 28

export const view = {
  cell: 24,     // px, stitch width
  scroll: 0,    // px the pattern is scrolled up
  panX: 0,      // px the pattern is moved right, in the grid (kept partly in view by the editor)
  flipped: false,   // the editor and preview mirrored left to right on screen (Ctrl + Alt + F), after turning
  rotated: false,   // the board and preview turned a quarter clockwise (Ctrl + Alt + R): row 1 on the left
  height: 0,    // px, board height
}

export const rowHeight = () => Math.round(view.cell * ROW_RATIO)

// Turned (view.rotated), the board and preview are drawn as usual, in their
// own coordinates, and turned a quarter clockwise by CSS (body.rotated), then
// mirrored left to right on screen if flipped (body.rotated.flipped). Not
// turned, the flip mirrors the columns as they are drawn (the gutter and row
// numbers stay on the left): see columnsMirrored.

export const columnsMirrored = () => view.flipped && !view.rotated

// A pointer's position ({ clientX, clientY }) in an element's own coordinates.
export function localPoint(element, { clientX, clientY }) {
  const box = element.getBoundingClientRect()
  if (!view.rotated) return { x: clientX - box.left, y: clientY - box.top }
  return { x: clientY - box.top, y: view.flipped ? clientX - box.left : box.right - clientX }
}

// A movement on screen, in the board's own coordinates.
export function localDelta(dx, dy) {
  if (!view.rotated) return { x: dx, y: dy }
  return { x: dy, y: view.flipped ? dx : -dx }
}

// Text drawn upright on screen, however the board is turned: turned, it is
// written along the rows, from (x, y), aligned by `align` (as on screen).
export function uprightText(ctx, text, x, y, align = 'center') {
  if (!view.rotated) {
    ctx.fillText(text, x, y)
    return
  }
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(-Math.PI / 2)
  if (view.flipped) ctx.scale(-1, 1)
  ctx.textAlign = align
  ctx.fillText(text, 0, 0)
  ctx.restore()
}

// Moving: four arrows. Built in, but 'move' itself is a plain arrow in some
// cursor themes (Adwaita, for one), where 'all-scroll' has the four arrows.
export const MOVE_CURSOR = 'all-scroll'

// A resize cursor as seen on screen, the view mirrored and turned.
const MIRRORED = { 'nwse-resize': 'nesw-resize', 'nesw-resize': 'nwse-resize' }
const TURNED = { 'ew-resize': 'ns-resize', 'ns-resize': 'ew-resize', ...MIRRORED }
export function screenCursor(cursor) {
  if (view.flipped) cursor = MIRRORED[cursor] ?? cursor
  if (view.rotated) cursor = TURNED[cursor] ?? cursor
  return cursor
}

const renderers = new Set()
let frame = 0

export function onRender(fn) {
  renderers.add(fn)
}

export function invalidate() {
  if (frame) return
  frame = requestAnimationFrame(() => {
    frame = 0
    for (const fn of renderers) fn()
  })
}

const origin = () => view.height / 2 + view.scroll

export const rowPosition = y => (origin() - y) / rowHeight()
export const rowAt = y => Math.floor(rowPosition(y))
export const rowBottom = row => origin() - row * rowHeight()

export function scrollBy(delta) {
  view.scroll = Math.max(0, view.scroll + delta)
  invalidate()
}

export function panBy(delta) {
  view.panX += delta
  invalidate()
}

export function scrollTo(scroll) {
  view.scroll = Math.max(0, scroll)
  invalidate()
}

// Centres a row vertically.
export function scrollToRow(row) {
  scrollTo((row + 0.5) * rowHeight())
}

// Zooms by whole pixels, keeping the row under `y` in place.
export function zoomAt(step, y) {
  const row = rowPosition(y)
  view.cell = clamp(view.cell + step, MIN_CELL, MAX_CELL)
  scrollTo(row * rowHeight() - view.height / 2 + y)
}
