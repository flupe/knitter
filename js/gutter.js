// The yarn gutter, left of the grid: each row shows its background (left half)
// and pattern (right half) yarns. Chunks override the default pair over a
// range of rows:
//   - drag on free space to create one
//   - drag a chunk to move it, drag its top/bottom edge to resize it
//   - click to pick its yarns (click free space for the default pair)
//   - right-click to delete it

import * as store from './state.js'
import { chunkAt, neighbours, sortChunks, segments, yarnById, newChunkPair } from './model.js'
import { onRender, rowAt, rowBottom, rowPosition, localPoint, uprightText, screenCursor } from './view.js'
import { fitCanvas, textColorFor } from './dom.js'
import { clamp } from './util.js'

const EDGE = 4          // px around a chunk boundary grabbing the edge
const INSET = 5         // px between the canvas border and the stripes
const DRAG_THRESHOLD = 4
const DEFAULT_INSET = 12 // px, wider for the default yarns: their stripes are thinner
const OUTLINE = '#f2f2f2'
const ACCENT = '#f0b060'
const FONT = '600 11px ui-monospace, Menlo, Consolas, monospace'

const CURSORS = { start: 'ns-resize', end: 'ns-resize', move: 'grab', create: 'cell' }

export function initGutter(canvas, { openPicker }) {
  let drag = null

  canvas.addEventListener('contextmenu', event => event.preventDefault())
  canvas.addEventListener('pointerdown', onDown)
  canvas.addEventListener('pointermove', onMove)
  canvas.addEventListener('pointerup', onUp)
  canvas.addEventListener('pointercancel', () => {
    drag = null
  })
  onRender(render)

  function pointer(event) {
    return localPoint(canvas, event)
  }

  function locate({ x, y }) {
    const p = store.pattern()
    for (const chunk of p.chunks) {
      if (Math.abs(y - rowBottom(chunk.end)) <= EDGE) return { kind: 'end', chunk, x, y }
      if (Math.abs(y - rowBottom(chunk.start)) <= EDGE) return { kind: 'start', chunk, x, y }
    }
    const row = rowAt(y)
    const chunk = chunkAt(p, row)
    return { kind: chunk ? 'move' : 'create', chunk: chunk ?? null, row, x, y }
  }

  function onDown(event) {
    const hit = locate(pointer(event))
    if (event.button === 2) {
      if (hit.chunk) store.commit(p => p.chunks.splice(p.chunks.indexOf(hit.chunk), 1))
      return
    }
    if (event.button !== 0) return
    if (hit.kind === 'create' && hit.row < 0) return
    drag = {
      ...hit,
      origin: hit.chunk && { start: hit.chunk.start, end: hit.chunk.end },
      grab: rowPosition(hit.y),
      moved: false,
      dirty: false,
    }
    canvas.setPointerCapture(event.pointerId)
    if (drag.kind === 'move') canvas.style.cursor = 'grabbing'
  }

  function onMove(event) {
    const { y } = pointer(event)
    if (!drag) {
      canvas.style.cursor = screenCursor(CURSORS[locate(pointer(event)).kind])
      return
    }
    if (!drag.moved && Math.abs(y - drag.y) < DRAG_THRESHOLD) return
    drag.moved = true

    const p = store.pattern()
    const position = rowPosition(y)
    if (drag.kind === 'create') {
      const gap = neighbours(p, { start: drag.row, end: drag.row + 1 })
      const row = clamp(Math.floor(position), gap.below, gap.above - 1)
      if (!drag.chunk) {
        edit(() => {
          drag.chunk = { start: drag.row, end: drag.row + 1, ...newChunkPair(p) }
          p.chunks.push(drag.chunk)
        })
      }
      resize(Math.min(drag.row, row), Math.max(drag.row, row) + 1)
      return
    }

    const { below, above } = neighbours(p, drag.chunk)
    const { start, end } = drag.chunk
    if (drag.kind === 'move') {
      const length = drag.origin.end - drag.origin.start
      const moved = clamp(drag.origin.start + Math.round(position - drag.grab), below, above - length)
      resize(moved, moved + length)
    } else if (drag.kind === 'end') {
      resize(start, clamp(Math.round(position), start + 1, above))
    } else {
      resize(clamp(Math.round(position), below, end - 1), end)
    }
  }

  function onUp(event) {
    if (!drag) return
    if (!drag.moved) openPicker(drag.chunk, event.clientX, event.clientY)
    else if (drag.dirty) store.change(sortChunks)
    drag = null
    canvas.style.cursor = screenCursor(CURSORS[locate(pointer(event)).kind])
  }

  // The first actual change of a drag records an undo step.
  function edit(mutate) {
    if (!drag.dirty) {
      store.checkpoint()
      drag.dirty = true
    }
    store.change(mutate)
  }

  function resize(start, end) {
    const chunk = drag.chunk
    if (chunk.start === start && chunk.end === end) return
    edit(() => {
      chunk.start = start
      chunk.end = end
    })
  }

  function render() {
    const { ctx, width, height } = fitCanvas(canvas)
    ctx.clearRect(0, 0, width, height)
    const p = store.pattern()
    const top = rowAt(0)
    const bottom = Math.max(0, rowAt(height))
    if (top >= 0) {
      for (const segment of segments(p, bottom, top)) drawSegment(ctx, p, segment, width, height)
    }
    ctx.fillStyle = ACCENT
    ctx.fillRect(0, rowBottom(0), width, 2)
  }

  function drawSegment(ctx, p, { start, end, pair, chunk }, width, height) {
    const gap = chunk ? 1 : 0
    const y1 = Math.max(rowBottom(end), -10) + gap
    const y2 = Math.min(rowBottom(start), height + 10) - gap
    // The default yarns are drawn as thinner stripes than chunks.
    const inset = chunk ? INSET : DEFAULT_INSET
    const half = (width - 2 * inset) / 2
    const off = yarnById(p, pair.off)
    const on = yarnById(p, pair.on)

    ctx.fillStyle = off.color
    ctx.fillRect(inset, y1, half, y2 - y1)
    ctx.fillStyle = on.color
    ctx.fillRect(inset + half, y1, half, y2 - y1)

    if (chunk) {
      ctx.strokeStyle = OUTLINE
      ctx.lineWidth = 1.5
      ctx.strokeRect(INSET - 1, y1, width - 2 * INSET + 2, y2 - y1)
      ctx.lineWidth = 1
      ctx.fillStyle = OUTLINE
      ctx.fillRect(width / 2 - 8, y1 + 2, 16, 2)
      ctx.fillRect(width / 2 - 8, y2 - 4, 16, 2)
    }

    const visibleTop = Math.max(y1, 0)
    const visibleBottom = Math.min(y2, height)
    if (visibleBottom - visibleTop < 16) return
    const y = (visibleTop + visibleBottom) / 2
    ctx.font = FONT
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = textColorFor(off.color)
    uprightText(ctx, off.label, inset + half / 2, y)
    ctx.fillStyle = textColorFor(on.color)
    uprightText(ctx, on.label, inset + half * 1.5, y)
    ctx.textAlign = 'start'
  }
}
