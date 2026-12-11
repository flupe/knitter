// The pattern grid: painting cells, drawn in the rows' yarn colours, and
// selecting / moving rectangles of cells.
//
// With repeats shown, dimmed copies of the pattern are drawn to its right
// (the pattern being periodic, this shows both seams without moving the
// pattern itself). They can be painted on too: columns wrap around.

import * as store from './state.js'
import { getCell, setCell, trimLayer, pairAt, yarnById, moveSelection, selectionContains, activeLayer, activeNode, activeEffect, editableLayer, editableNode, definedRows, lowestRow, movable, placeMoved, toMask } from './model.js'
import { sourceCell, cellCopies, repeatInfo, pathTo, boundingBox, evaluateField, evaluateNode, isSource, walk, effectSteps, WIDTH } from './layertree.js'
import { derived } from './derived.js'
import { view, onRender, invalidate, rowAt, rowBottom, rowHeight, rowPosition, localPoint, uprightText, screenCursor, columnsMirrored, MOVE_CURSOR } from './view.js'
import { editing, select, shifted, selectedRepeat, drawTarget, isPaintTool, currentTool } from './tools.js'
import { el, fitCanvas } from './dom.js'
import { drawImages, drawImageHandles, imageHandleAt, handleCursor, dragImage, addImageFiles, clipToGroups } from './imageview.js'
import { lerp, mod } from './util.js'

const NUMBERS_WIDTH = 40   // row numbers column, fixed at the left of the grid
const PAN_MARGIN = 48      // px of the pattern kept in view when panning

// Where the pattern starts: right of the row numbers, moved by the pan.
const fabricLeft = () => NUMBERS_WIDTH + view.panX
const FONT = '11px ui-monospace, Menlo, Consolas, monospace'
const MINOR_LINE = 'rgba(0, 0, 0, 0.2)'
const MAJOR_LINE = 'rgba(0, 0, 0, 0.5)'
const REPEAT_LINE = 'rgba(0, 0, 0, 0.85)'
const ACCENT = '#f0b060'
const MUTED = '#8c8c8c'
const TEXT = '#f2f2f2'
const BEYOND_CARD_ALPHA = 0.35
const REPEAT_ALPHA = 0.55
const DIM_WASH = 'rgba(64, 64, 64, 0.7)'   // over cells the selected node did not draw
const HANDLE_RADIUS = 6         // px, the origin of a repeat's vector
const TIP_RADIUS = 4            // px, its tip (a handle)
const COPY_LIMIT = 200          // copies drawn either way, at most
const MASK_COLOR = '#7fc8d8'
const EDGE_REACH = 4            // px either side of a mask's edge to grab it

const repeatsOf = p => p.options.showRepeats ? p.options.repeats : 0

// The selection is drawn by DOM boxes over the canvas, their borders animated in CSS.
function segment(ctx, [x1, y1], [x2, y2]) {
  ctx.beginPath()
  ctx.moveTo(x1, y1)
  ctx.lineTo(x2, y2)
  ctx.stroke()
}

// A filled circle, ringed with the accent.
function dot(ctx, [x, y], radius, fill) {
  ctx.beginPath()
  ctx.arc(x, y, radius, 0, Math.PI * 2)
  ctx.fillStyle = fill
  ctx.fill()
  ctx.lineWidth = 2
  ctx.strokeStyle = ACCENT
  ctx.stroke()
}

// The copies k of a repeat drawn in the editor.
function copyRange({ count, infinite, both, dx, dy }) {
  let high = infinite ? Infinity : count - 1
  if (dy === 0) high = Math.min(high, dx === 0 ? 0 : WIDTH - 1)
  return { low: both ? -high : 0, high }
}

export function initEditor(canvas, selectionLayer) {
  let hover = null
  // The pointer's last position over the canvas ({ clientX, clientY }): the
  // hovered cell is found again from it when the view changes under a still
  // pointer (flipped, zoomed, scrolled).
  let lastPointer = null
  let pointer = null   // last cell under the pointer, inside the grid or not
  let overTip = false  // the pointer is on the selected repeat's vector tip
  let overEdge = null  // the edge of the selected node's mask under the pointer
  let overImage = null // the handle of the selected image under the pointer
  let cursor = null
  // { kind: 'paint', value ('on', 'bg' or null), last, dirty }
  // { kind: 'select', anchor }
  // { kind: 'move', grab, selection, base, dx, dy, dirty }
  // { kind: 'vector', origin, dirty }
  // { kind: 'edge', edge ('bottom', 'top', 'left' or 'right'), dirty }
  // { kind: 'image', handle, start (canvas px), base (placement), dirty }
  let drag = null

  canvas.addEventListener('contextmenu', event => event.preventDefault())
  // Image files dropped anywhere on the board become image layers.
  const board = canvas.closest('.board') ?? canvas
  board.addEventListener('dragover', event => {
    if (!event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
  })
  board.addEventListener('drop', event => {
    const files = [...event.dataTransfer.files].filter(file => file.type.startsWith('image/'))
    if (!files.length) return
    event.preventDefault()
    addImageFiles(files, rowPosition(localPoint(canvas, event).y))
  })
  canvas.addEventListener('pointerdown', onDown)
  canvas.addEventListener('pointermove', onMove)
  canvas.addEventListener('pointerup', onUp)
  canvas.addEventListener('pointercancel', onUp)
  canvas.addEventListener('pointerleave', () => {
    hover = null
    lastPointer = null
    pointer = null
    invalidate()
  })
  onRender(render)

  // Mirrored (view.flipped), the stitches are drawn reversed left to right
  // over the pattern and its repeats: x in the canvas ↔ x as if not mirrored.
  function mirror(x) {
    if (!columnsMirrored()) return x
    const span = (repeatsOf(store.pattern()) + 1) * WIDTH * view.cell
    return 2 * fabricLeft() + span - x
  }

  // The pointer in the canvas's own coordinates, as if not mirrored.
  function canvasPoint(event) {
    const { x, y } = localPoint(canvas, event)
    return { x: mirror(x), y }
  }

  // `col` is unwrapped: past the width over the repeats.
  function cellAt(event) {
    const { x, y } = canvasPoint(event)
    return { row: rowAt(y), col: Math.floor((x - fabricLeft()) / view.cell) }
  }

  function inside({ row, col }) {
    const p = store.pattern()
    return row >= 0 && col >= 0 && col < (repeatsOf(p) + 1) * p.width
  }

  function onDown(event) {
    const cell = cellAt(event)
    const p = store.pattern()

    // The vector's tip takes precedence over the tools.
    const tip = event.button === 0 && onVectorTip(event)
    if (tip) {
      drag = { kind: 'vector', origin: tip.origin, dirty: false }
      canvas.setPointerCapture(event.pointerId)
      updateCursor()
      return
    }

    // Then the selected image's handles.
    const image = event.button === 0 && imageHandleOf(event)
    if (image) {
      const node = activeNode(p)
      drag = { kind: 'image', handle: image, start: canvasPoint(event), base: { ...node }, dirty: false }
      canvas.setPointerCapture(event.pointerId)
      updateCursor()
      return
    }

    // Then the edges of the selected node's mask.
    const edge = event.button === 0 && maskEdgeAt(event)
    if (edge) {
      drag = { kind: 'edge', edge, dirty: false }
      canvas.setPointerCapture(event.pointerId)
      updateCursor()
      return
    }

    const tool = currentTool(p)
    if (tool === 'select') {
      if (event.button !== 0) return
      select(null)
      if (!inside(cell)) return
      drag = { kind: 'select', anchor: cell }
      canvas.setPointerCapture(event.pointerId)
      updateCursor()
      return
    }

    // Moves the selection if there is one (on a layer), the selected node otherwise.
    if (tool === 'move') {
      if (event.button !== 0) return
      const layer = activeLayer(p)
      if (editing.selection && layer) {
        drag = {
          kind: 'move',
          grab: cell,
          selection: editing.selection,
          base: { rows: layer.rows.slice(), background: layer.background.slice(), chunks: p.chunks.map(chunk => ({ ...chunk })) },
          dx: 0,
          dy: 0,
          dirty: false,
        }
      } else if (!editing.selection) {
        const node = activeNode(p)
        const lowest = lowestRow(node)
        if (lowest < 0) return
        drag = {
          kind: 'shift',
          grab: cell,
          id: node.id,
          lowest,
          base: movable(node),
          dx: 0,
          dy: 0,
          dirty: false,
        }
      } else {
        return
      }
      canvas.setPointerCapture(event.pointerId)
      updateCursor()
      return
    }

    // Painting: the left or right button (see paintValue).
    if (!isPaintTool(tool)) return
    if (event.button !== 0 && event.button !== 2) return
    if (!inside(cell) || !drawTarget(p)) return
    drag = { kind: 'paint', value: paintValue(event), last: cell, dirty: false }
    canvas.setPointerCapture(event.pointerId)
    paint(cell)
  }

  function onMove(event) {
    lastPointer = { clientX: event.clientX, clientY: event.clientY }
    const cell = cellAt(event)
    hover = inside(cell) ? cell : null
    pointer = cell
    overTip = !drag && Boolean(onVectorTip(event))
    overImage = drag || overTip ? null : imageHandleOf(event)
    overEdge = drag || overTip || overImage ? null : maskEdgeAt(event)
    updateCursor()
    invalidate()

    if (drag?.kind === 'paint') paintTo(cell)
    else if (drag?.kind === 'select') selectTo(cell)
    else if (drag?.kind === 'move') moveTo(cell)
    else if (drag?.kind === 'shift') shiftTo(cell)
    else if (drag?.kind === 'vector') vectorTo(cell)
    else if (drag?.kind === 'edge') edgeTo(event)
    else if (drag?.kind === 'image') imageTo(event)
  }

  // The handle of the selected image (if one is) under the pointer.
  function imageHandleOf(event) {
    const node = activeNode(store.pattern())
    if (node.kind !== 'image' || !pathTo(store.pattern(), node.id).every(step => step.visible)) return null
    const { x, y } = canvasPoint(event)
    return imageHandleAt(node, fabricLeft(), x, y)
  }

  function imageTo(event) {
    const placement = dragImage(drag.base, drag.handle, drag.start, canvasPoint(event), fabricLeft(), {
      free: event.shiftKey,
      snap: event.shiftKey,
    })
    if (!drag.dirty) {
      store.checkpoint()
      drag.dirty = true
    }
    store.change(p => Object.assign(activeNode(p), placement))
  }



  // Also called on render: the selection can change under a still pointer.
  function updateCursor() {
    const edge = drag?.kind === 'edge' ? drag.edge : overEdge
    const image = drag?.kind === 'image' ? drag.handle : overImage
    const next = image ? (image.kind === 'rotate' && drag ? 'grabbing' : handleCursor(activeNode(store.pattern()), image))
      : edge ? (edge === 'left' || edge === 'right' ? 'ew-resize' : 'ns-resize')
      : ['move', 'shift', 'vector'].includes(drag?.kind) ? 'grabbing'
        : overTip ? 'grab' : !currentTool() ? 'default' : currentTool() === 'move' ? MOVE_CURSOR : 'crosshair'
    if (next === cursor) return
    cursor = next
    canvas.style.cursor = screenCursor(cursor)
  }

  function onUp() {
    if (drag?.dirty && drag.kind !== 'vector' && drag.kind !== 'edge' && drag.kind !== 'image') {
      store.change(p => {
        const target = drawTarget(p)
        if (target) trimLayer(target.layer)
      })
    }
    drag = null
    updateCursor()
  }

  // Draw: the pattern yarn, or the background yarn with the right button,
  // Alt or Ctrl (Ctrl + click being the right click on macOS); erase makes
  // cells transparent.
  function paintValue(event) {
    if (currentTool() === 'erase') return null
    return event.button === 2 || event.altKey || event.ctrlKey ? 'bg' : 'on'
  }

  function paintTo(cell) {
    const steps = Math.max(Math.abs(cell.row - drag.last.row), Math.abs(cell.col - drag.last.col))
    for (let step = 1; step <= steps; step++) {
      paint({
        row: Math.round(lerp(drag.last.row, cell.row, step / steps)),
        col: Math.round(lerp(drag.last.col, cell.col, step / steps)),
      })
    }
    drag.last = cell
  }

  function paint(cell) {
    if (!inside(cell)) return
    const p = store.pattern()
    const target = drawTarget(p)
    if (!target) return
    // Through the repeats (see drawTarget), drawing on any copy draws on the original.
    const { layer, via } = target
    const { row, col } = sourceCell(p, layer.id, cell.row, mod(cell.col, p.width), via)
    if (row < 0) return
    if (pathTo(p, layer.id).every(node => node.visible) && getCell(layer, row, col) === drag.value) return
    if (!drag.dirty) {
      store.checkpoint()
      drag.dirty = true
    }
    store.change(p => setCell(editableNode(p, layer.id), row, col, drag.value))
  }

  function selectTo(cell) {
    const { anchor } = drag
    const row = Math.max(0, cell.row)
    select({
      start: Math.min(anchor.row, row),
      end: Math.max(anchor.row, row) + 1,
      left: Math.min(anchor.col, cell.col),
      cols: Math.min(Math.abs(cell.col - anchor.col) + 1, store.pattern().width),
    })
  }

  // Always moves from the state at the start of the drag, so the moved cells
  // never erase anything they pass over.
  // Moves the selected node's layers, always from their state at the start of the drag.
  function shiftTo(cell) {
    const dx = cell.col - drag.grab.col
    const dy = Math.max(cell.row - drag.grab.row, -drag.lowest)
    if (dx === drag.dx && dy === drag.dy) return
    drag.dx = dx
    drag.dy = dy
    if (!drag.dirty) {
      store.checkpoint()
      drag.dirty = true
    }
    const { base, id } = drag
    store.change(p => {
      editableNode(p, id)
      placeMoved(p, base, dx, dy)
    })
  }

  function moveTo(cell) {
    const dx = cell.col - drag.grab.col
    const dy = Math.max(cell.row - drag.grab.row, -drag.selection.start)
    if (dx === drag.dx && dy === drag.dy) return
    drag.dx = dx
    drag.dy = dy
    if (!drag.dirty) {
      store.checkpoint()
      drag.dirty = true
    }
    const { base, selection } = drag
    store.change(p => {
      const layer = editableLayer(p)
      layer.rows = base.rows.slice()
      layer.background = base.background.slice()
      p.chunks = base.chunks.map(chunk => ({ ...chunk }))
      moveSelection(p, layer, selection, dx, dy, editing.opaque)
    })
    select(shifted(selection, dx, dy))
  }

  function render() {
    const p = store.pattern()
    if (lastPointer && !drag) {
      const cell = cellAt(lastPointer)
      hover = inside(cell) ? cell : null
      pointer = cell
    }
    const { card, rows: design, active: activeRows } = derived()
    // Stitches from other nodes are dimmed, unless the active one is hidden.
    const dimOthers = pathTo(p, p.active).every(node => node.visible)
    const cell = view.cell
    const height = rowHeight()
    const copies = repeatsOf(p) + 1
    const patternWidth = p.width * cell
    const { ctx, width, height: canvasHeight } = fitCanvas(canvas)
    ctx.clearRect(0, 0, width, canvasHeight)
    // Some of the pattern stays in view.
    view.panX = Math.max(PAN_MARGIN - copies * patternWidth, Math.min(width - NUMBERS_WIDTH - PAN_MARGIN, view.panX))
    const left = fabricLeft()
    const right = left + copies * patternWidth

    // The pattern (and images) right of the row numbers.
    ctx.save()
    ctx.beginPath()
    ctx.rect(NUMBERS_WIDTH, 0, width - NUMBERS_WIDTH, canvasHeight)
    ctx.clip()
    flip(ctx, left, right)

    const top = rowAt(0)
    const bottom = Math.max(0, rowAt(canvasHeight))
    const origin = rowBottom(0)
    // Shown unaffected by its groups: the selected node's own cells, over the design.
    const selectedNode = activeNode(p)
    const raw = editing.raw && !isSource(selectedNode) && effectSteps(p, selectedNode.id).length
      ? evaluateNode(selectedNode, top + 1, false)
      : null

    for (let row = bottom; row <= top; row++) {
      const y = rowBottom(row) - height
      const pair = pairAt(p, row)
      const off = yarnById(p, pair.off).color
      const on = yarnById(p, pair.on).color
      let bits = design[row] ?? 0
      let mine = activeRows[row] ?? { on: 0, bg: 0 }
      if (raw) {
        mine = raw[row] ?? mine
        if (raw[row]) bits = (bits & ~(mine.on | mine.bg)) | mine.on
      }
      const own = dimOthers ? mine.on : bits
      const ownBackground = dimOthers ? mine.bg : ~0
      const alpha = row < card.designHeight ? 1 : BEYOND_CARD_ALPHA
      for (let copy = 0; copy < copies; copy++) {
        const rowAlpha = copy === 0 ? alpha : alpha * REPEAT_ALPHA
        const x = left + copy * patternWidth
        for (let col = 0; col < p.width; col++) {
          // Cells the selected node did not draw (pattern or background) are
          // washed out towards grey: fading them to black would make the
          // selected node's dark yarns look dimmed too.
          const stitch = (bits >> col) & 1
          const drawn = ((stitch ? own : ownBackground) >> col) & 1
          ctx.globalAlpha = rowAlpha
          ctx.fillStyle = stitch ? on : off
          ctx.fillRect(x + col * cell, y, cell, height)
          if (!drawn) {
            ctx.fillStyle = DIM_WASH
            ctx.fillRect(x + col * cell, y, cell, height)
          }
        }
      }
    }
    ctx.globalAlpha = 1

    if (top >= 0) {
      const lineBottom = Math.min(canvasHeight, origin)
      for (let col = 0; col <= copies * p.width; col++) {
        const local = col % p.width
        ctx.fillStyle = local === 0 ? REPEAT_LINE : local % 4 === 0 ? MAJOR_LINE : MINOR_LINE
        ctx.fillRect(left + col * cell, 0, 1, lineBottom)
      }
      if (p.options.interleave) {
        ctx.fillStyle = ACCENT
        ctx.fillRect(left + patternWidth / 2, 0, 1, lineBottom)
      }
      for (let row = bottom; row <= top + 1; row++) {
        ctx.fillStyle = row % 5 === 0 ? MAJOR_LINE : MINOR_LINE
        ctx.fillRect(left, rowBottom(row), right - left, 1)
      }
    }
    drawImages(ctx, p, left, patternWidth, origin, editing.raw ? activeNode(p).id : null, p.active)
    drawFieldPreview(ctx, p, left, bottom, top)
    ctx.restore()

    ctx.font = FONT
    ctx.textAlign = 'right'
    ctx.textBaseline = 'middle'
    for (let row = bottom; row <= top; row++) {
      const isHovered = hover?.row === row
      if (!isHovered && row !== 0 && (row + 1) % 5 !== 0) continue
      ctx.fillStyle = isHovered ? TEXT : MUTED
      const y = rowBottom(row) - height / 2
      if (view.rotated) uprightText(ctx, String(row + 1), NUMBERS_WIDTH / 2, y)
      else ctx.fillText(String(row + 1), NUMBERS_WIDTH - 8, y)
    }

    ctx.fillStyle = ACCENT
    ctx.fillRect(0, origin, width, 2)

    if (card.designHeight > 0) {
      const y = rowBottom(card.designHeight)
      ctx.strokeStyle = ACCENT
      ctx.setLineDash([6, 4])
      ctx.beginPath()
      ctx.moveTo(0, y)
      ctx.lineTo(width, y)
      ctx.stroke()
      ctx.setLineDash([])
      // Beyond the card's last row: above the line, or right of it, turned.
      if (view.rotated) uprightText(ctx, card.loop ? 'loop' : 'end', NUMBERS_WIDTH / 2, y - 4, view.flipped ? 'right' : 'left')
      else ctx.fillText(card.loop ? 'loop' : 'end', NUMBERS_WIDTH - 8, y - 8)
    }
    ctx.textAlign = 'start'

    // Overlays stay above row 1, right of the row numbers.
    ctx.save()
    ctx.beginPath()
    ctx.rect(NUMBERS_WIDTH, 0, width - NUMBERS_WIDTH, origin + 1)
    ctx.clip()
    flip(ctx, left, right)
    const repeat = selectedRepeat(p)
    if (repeat?.enabled) drawRepeat(ctx, repeat, left, right, canvasHeight)
    const selectedLayer = activeLayer(p)
    const layerBox = selectedLayer && boundingBox(definedRows(selectedLayer))
    if (layerBox) {
      ctx.save()
      ctx.strokeStyle = ACCENT
      outlineBox(ctx, layerBox, 0, 0, left, canvasHeight)
      ctx.restore()
    }

    const mask = selectedShape(p)
    if (mask) drawMask(ctx, mask, left, right, canvasHeight)
    const selected = activeNode(p)
    if (selected.kind === 'image' && pathTo(p, selected.id).every(step => step.visible)) drawImageHandles(ctx, selected, left)
    ctx.restore()

    updateCursor()
    placeSelection(p, left, copies)

    if (hover && !drag && !overTip && !overEdge && !overImage && isPaintTool(currentTool(p))) {
      // The cell drawn on (accent, in repeats) and everywhere it shows.
      const target = drawTarget(p)
      const col = mod(hover.col, p.width)
      const source = target ? sourceCell(p, target.layer.id, hover.row, col, target.via) : { row: hover.row, col }
      // Shown unaffected: the one cell, where the pointer is.
      // With an effect selected, the copies up to it.
      const cells = target && !target.raw ? cellCopies(p, target.layer.id, source.row, source.col, bottom, top, target.via) : [source]
      ctx.save()
      flip(ctx, left, right)
      ctx.lineWidth = 2
      for (const target of cells) {
        const isSource = target.row === source.row && target.col === source.col
        ctx.strokeStyle = isSource && cells.length > 1 ? ACCENT : TEXT
        for (let copy = 0; copy < copies; copy++) {
          const x = left + copy * patternWidth + target.col * cell
          ctx.strokeRect(x + 1, rowBottom(target.row) - height + 1, cell - 1, height - 1)
        }
      }
      ctx.restore()
    }
  }

  // The selected repeat: its content's bounding box, the copies' boxes
  // (fainter), and the vector from the origin (the centre of the box) to the
  // next copy, also drawn, fainter, between the next copies. The tip is a
  // handle, dragged to edit the vector.
  function drawRepeat(ctx, repeat, left, right, viewHeight) {
    const p = store.pattern()
    const cell = view.cell
    const { box, origin } = repeatInfo(p, repeat.id)
    const { low, high } = copyRange(repeat)
    const visible = (a, b) => !(a[1] > viewHeight + cell && b[1] > viewHeight + cell) && !(a[1] < -cell && b[1] < -cell)
    ctx.save()
    ctx.strokeStyle = ACCENT
    ctx.fillStyle = ACCENT

    if (box) {
      const outline = k => outlineBox(ctx, box, k * repeat.dy, k * repeat.dx, left, viewHeight)
      ctx.lineWidth = 1
      ctx.setLineDash([4, 4])
      ctx.globalAlpha = 0.5
      for (let k = Math.max(low, -COPY_LIMIT); k <= Math.min(high, COPY_LIMIT); k++) if (k) outline(k)
      ctx.setLineDash([])
      ctx.globalAlpha = 1
      outline(0)
    }

    const at = k => cellCenter(origin.row + k * repeat.dy, origin.col + k * repeat.dx, left)
    ctx.lineWidth = 2
    ctx.globalAlpha = 0.35
    for (let k = Math.max(low, -COPY_LIMIT); k < Math.min(high, COPY_LIMIT); k++) {
      if (k === 0 || !visible(at(k), at(k + 1))) continue
      segment(ctx, at(k), at(k + 1))
      dot(ctx, at(k + 1), TIP_RADIUS, ACCENT)
    }
    ctx.globalAlpha = 1
    segment(ctx, at(0), at(1))
    dot(ctx, at(0), HANDLE_RADIUS, TEXT)
    dot(ctx, at(1), TIP_RADIUS, ACCENT)
    ctx.restore()
  }

  // A bounding box, moved by (dRow, dCol); boxes wrapping around the columns
  // are drawn in two parts.
  function outlineBox(ctx, box, dRow, dCol, left, viewHeight) {
    const cell = view.cell
    const top = rowBottom(box.top + 1 + dRow)
    const bottom = rowBottom(box.bottom + dRow)
    if (bottom < 0 || top > viewHeight) return
    const first = mod(box.left + dCol, WIDTH)
    const parts = [[first, Math.min(box.cols, WIDTH - first)]]
    if (first + box.cols > WIDTH) parts.push([0, first + box.cols - WIDTH])
    for (const [col, cols] of parts) ctx.strokeRect(left + col * cell + 0.5, top + 0.5, cols * cell, bottom - top)
  }

  // A noise makes no stitches unless dithered: like an image, its grey values
  // are shown over the grid, clipped by its masks; dithered by an enabled effect,
  // its stitches show instead, unless it is selected and shown unaffected.
  function drawFieldPreview(ctx, p, left, bottom, top) {
    const height = rowHeight()
    for (const { node } of walk(p.layers)) {
      if (node.kind !== 'noise' || !pathTo(p, node.id).every(step => step.visible)) continue
      ctx.save()
      if (clipToGroups(ctx, p, node, left, editing.raw && node.id === activeNode(p).id, p.active)) {
        evaluateField(node, bottom, top, false).forEach(({ v, a }, i) => {
          const y = rowBottom(bottom + i) - height
          for (let col = 0; col < WIDTH; col++) {
            if (!a[col]) continue
            const grey = Math.round(v[col] * 255)
            ctx.globalAlpha = 0.85 * a[col]
            ctx.fillStyle = `rgb(${grey} ${grey} ${grey})`
            ctx.fillRect(left + col * view.cell, y, view.cell, height)
          }
        })
      }
      ctx.restore()
    }
  }

  // The selected mask's shape (if on), or null.
  function selectedShape(p) {
    const effect = activeEffect(p)
    return effect?.kind === 'mask' && effect.enabled ? effect.shape : null
  }

  // The selected mask's shape: rows as lines across the grid, a rectangle as a
  // box (in two parts when it wraps round), dashed when inverted.
  function drawMask(ctx, mask, left, right, viewHeight) {
    ctx.save()
    ctx.strokeStyle = MASK_COLOR
    ctx.lineWidth = 2
    if (mask.invert) ctx.setLineDash([6, 4])
    if (mask.kind === 'rows') {
      for (const y of [rowBottom(mask.top + 1), rowBottom(mask.bottom)]) {
        if (y >= -2 && y <= viewHeight + 2) segment(ctx, [left, y], [right, y])
      }
    } else {
      const cols = mod(mask.right - mask.left, WIDTH) + 1
      outlineBox(ctx, { bottom: mask.bottom, top: mask.top, left: mask.left, cols }, 0, 0, left, viewHeight)
    }
    ctx.restore()
  }

  // The edge of the selected node's mask near the pointer, if any.
  function maskEdgeAt(event) {
    const mask = selectedShape(store.pattern())
    if (!mask) return null
    const { x, y } = canvasPoint(event)
    const cell = view.cell
    const near = (a, b) => Math.abs(a - b) <= EDGE_REACH
    const rowsTop = rowBottom(mask.top + 1)
    const rowsBottom = rowBottom(mask.bottom)
    if (mask.kind === 'rows') {
      if (localPoint(canvas, event).x < NUMBERS_WIDTH) return null
      return near(y, rowsTop) ? 'top' : near(y, rowsBottom) ? 'bottom' : null
    }
    // Columns as drawn: the box's start, and its end (wrapped round, it is drawn in two parts).
    const xLeft = fabricLeft() + mask.left * cell
    const xRight = fabricLeft() + (mask.right + 1) * cell
    const wraps = mask.left > mask.right
    const inCols = wraps ? x >= xLeft || x <= xRight : x >= xLeft - EDGE_REACH && x <= xRight + EDGE_REACH
    const inRows = y >= rowsTop - EDGE_REACH && y <= rowsBottom + EDGE_REACH
    if (inRows && near(x, xLeft)) return 'left'
    if (inRows && near(x, xRight)) return 'right'
    if (inCols && x >= fabricLeft() && x <= fabricLeft() + WIDTH * cell) {
      if (near(y, rowsTop)) return 'top'
      if (near(y, rowsBottom)) return 'bottom'
    }
    return null
  }

  // Moves the dragged mask edge to the grid line nearest the pointer.
  function edgeTo(event) {
    const current = selectedShape(store.pattern())
    if (!current) return
    const point = canvasPoint(event)
    const mask = { ...current }
    if (drag.edge === 'top' || drag.edge === 'bottom') {
      // The line between rows line - 1 and line.
      const line = Math.max(0, rowAt(point.y - rowHeight() / 2))
      if (drag.edge === 'top') mask.top = Math.max(mask.bottom, line - 1)
      else mask.bottom = Math.min(mask.top, line)
    } else {
      const line = Math.max(0, Math.min(WIDTH, Math.round((point.x - fabricLeft()) / view.cell)))
      // A box not wrapping round stays so: its edges do not cross.
      const wraps = mask.left > mask.right
      if (drag.edge === 'left') mask.left = wraps ? Math.min(line, WIDTH - 1) : Math.min(line, mask.right)
      else mask.right = wraps ? Math.max(line - 1, 0) : Math.max(line - 1, mask.left)
    }
    const next = toMask(mask)
    if (JSON.stringify(next) === JSON.stringify(current)) return
    if (!drag.dirty) {
      store.checkpoint()
      drag.dirty = true
    }
    store.change(p => {
      activeEffect(p).shape = next
    })
  }

  function cellCenter(row, col, left = fabricLeft()) {
    return [left + (col + 0.5) * view.cell, rowBottom(row) - rowHeight() / 2]
  }

  // The selected repeat's origin, if the pointer is on its vector's tip.
  function onVectorTip(event) {
    const repeat = selectedRepeat(store.pattern())
    if (!repeat?.enabled) return null
    const { origin } = repeatInfo(store.pattern(), repeat.id)
    const [x, y] = cellCenter(origin.row + repeat.dy, origin.col + repeat.dx)
    const point = canvasPoint(event)
    const distance = Math.hypot(point.x - x, point.y - y)
    return distance <= Math.max(TIP_RADIUS + 6, view.cell / 2) ? { origin } : null
  }

  function vectorTo(cell) {
    const { origin } = drag
    const dx = Math.max(-(WIDTH - 1), Math.min(WIDTH - 1, cell.col - origin.col))
    const dy = cell.row - origin.row
    const repeat = selectedRepeat(store.pattern())
    if (!repeat || (repeat.dx === dx && repeat.dy === dy)) return
    if (!drag.dirty) {
      store.checkpoint()
      drag.dirty = true
    }
    store.change(() => {
      repeat.dx = dx
      repeat.dy = dy
    })
  }

  // One box per copy, plus one before the first: a selection can wrap around the
  // edges. The layer covers the grid only, clipping the boxes outside it.
  // Draws what follows mirrored about the middle of [left, right] (the
  // pattern and its repeats), if the view is flipped. Text is not drawn there.
  function flip(ctx, left, right) {
    if (!columnsMirrored()) return
    ctx.translate(left + right, 0)
    ctx.scale(-1, 1)
  }

  function placeSelection(p, left, copies) {
    const selection = editing.selection
    selectionLayer.hidden = !selection
    if (!selection) return

    // The layer covers the grid right of the row numbers; boxes are placed from the pattern's start.
    const offset = left - NUMBERS_WIDTH
    // Mirrored with the stitches, about the middle of the pattern and its repeats.
    selectionLayer.style.transform = columnsMirrored() ? 'scaleX(-1)' : ''
    selectionLayer.style.transformOrigin = `${offset + (copies * p.width * view.cell) / 2}px 0`
    while (selectionLayer.children.length < copies + 1) selectionLayer.append(el('div', { class: 'selection' }))
    while (selectionLayer.children.length > copies + 1) selectionLayer.lastChild.remove()

    const first = mod(selection.left, p.width)
    const top = rowBottom(selection.end)
    for (let copy = -1; copy < copies; copy++) {
      const box = selectionLayer.children[copy + 1].style
      box.left = `${offset + (first + copy * p.width) * view.cell}px`
      box.top = `${top}px`
      box.width = `${selection.cols * view.cell + 1}px`
      box.height = `${rowBottom(selection.start) - top + 1}px`
    }
  }
}
