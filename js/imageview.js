// Image layers in the editor: drawing them over the grid, and the handles of
// the selected one (move inside it, resize from a corner, rotate from the
// handle above it).
//
// An image's frame on screen: its centre (px), half its width and height
// (px), and its angle (radians, clockwise). Flips only apply to the picture.

import * as store from './state.js'
import { addImage, imageFor, isMissing, SUPERSAMPLE, MAX_ROWS } from './images.js'
import { addImageLayer } from './model.js'
import { view, rowBottom, rowPosition, rowHeight, ROW_RATIO, MOVE_CURSOR } from './view.js'
import { pathTo, walk, effectSteps, WIDTH, evaluateField, fieldExtent } from './layertree.js'

const ACCENT = '#f0b060'
const GRAB = 7              // px around a handle that grabs it
const ROTATE_OFFSET = 22    // px from the top edge to the rotation handle
const MIN_SIZE = 4          // px, the smallest an image can be made
const SNAP = 15             // degrees, rotation steps with Shift

export function frame(node, left) {
  return {
    cx: left + node.x * view.cell,
    cy: rowBottom(node.y),
    hw: (node.width * view.cell) / 2,
    hh: (node.height * rowHeight()) / 2,
    angle: (node.rotation * Math.PI) / 180,
  }
}

function toLocal(f, x, y) {
  const dx = x - f.cx
  const dy = y - f.cy
  const cos = Math.cos(-f.angle)
  const sin = Math.sin(-f.angle)
  return { x: dx * cos - dy * sin, y: dx * sin + dy * cos }
}

function toScreen(f, x, y) {
  const cos = Math.cos(f.angle)
  const sin = Math.sin(f.angle)
  return { x: f.cx + x * cos - y * sin, y: f.cy + x * sin + y * cos }
}

// The image nodes shown: visible, as are the groups holding them; bottom first.
export function shownImages(p) {
  return [...walk(p.layers)]
    .map(entry => entry.node)
    .filter(node => node.kind === 'image' && pathTo(p, node.id).every(step => step.visible))
}

// Clips drawing to what the effects applying to a source (image, noise) let
// show of it: the shapes of their masks (repeats are not shown). False if
// one dithers it: its stitches are what shows of it. `raw`: shown
// unaffected, nothing clipped. With an effect applying to it selected
// (`selectedId`), only the effects up to it count: the source shows as it is
// at that step, even if dithered later.
export function clipToGroups(ctx, p, node, left, raw = false, selectedId = null) {
  if (raw) return true
  const steps = effectSteps(p, node.id)
  const upTo = steps.findIndex(step => step.effect.id === selectedId)
  const effects = (upTo < 0 ? steps : steps.slice(0, upTo + 1)).map(step => step.effect).filter(effect => effect.enabled)
  if (effects.some(effect => effect.kind === 'dither')) return false
  const width = WIDTH * view.cell
  for (const { kind, shape } of effects) {
    if (kind !== 'mask') continue
    const top = rowBottom(shape.top + 1)
    const height = rowBottom(shape.bottom) - top
    ctx.beginPath()
    if (shape.kind === 'rows') ctx.rect(left, top, width, height)
    else {
      const cols = ((shape.right - shape.left + WIDTH) % WIDTH) + 1
      ctx.rect(left + shape.left * view.cell, top, Math.min(cols, WIDTH - shape.left) * view.cell, height)
      if (shape.left + cols > WIDTH) ctx.rect(left, top, (shape.left + cols - WIDTH) * view.cell, height)
    }
    // Inverted: everything but the shape.
    if (shape.invert) ctx.rect(left - 1e5, -1e5, 2e5, 2e5)
    ctx.clip('evenodd')
  }
  return true
}

// Draws the shown images, clipped to the grid (`width` px from `left`, above
// `bottom`) and to their groups, but for the one shown unaffected (`rawId`).
export function drawImages(ctx, p, left, width, bottom, rawId = null, selectedId = null) {
  const images = shownImages(p)
  if (!images.length) return
  ctx.save()
  ctx.beginPath()
  ctx.rect(left, 0, width, bottom)
  ctx.clip()
  for (const node of images) {
    const f = frame(node, left)
    ctx.save()
    if (!clipToGroups(ctx, p, node, left, node.id === rawId, selectedId)) {
      ctx.restore()
      continue
    }
    ctx.translate(f.cx, f.cy)
    ctx.rotate(f.angle)
    const image = imageFor(node.image)
    if (image) {
      ctx.scale(node.flipX ? -1 : 1, node.flipY ? -1 : 1)
      ctx.globalAlpha = node.opacity
      ctx.imageSmoothingEnabled = true
      ctx.drawImage(image, -f.hw, -f.hh, f.hw * 2, f.hh * 2)
    } else if (isMissing(node.image)) {
      // Not in this browser (nor in the file it came from): a crossed box.
      ctx.strokeStyle = '#ff7a66'
      ctx.setLineDash([4, 4])
      ctx.strokeRect(-f.hw, -f.hh, f.hw * 2, f.hh * 2)
      ctx.beginPath()
      ctx.moveTo(-f.hw, -f.hh)
      ctx.lineTo(f.hw, f.hh)
      ctx.moveTo(f.hw, -f.hh)
      ctx.lineTo(-f.hw, f.hh)
      ctx.stroke()
    }
    ctx.restore()
  }
  ctx.restore()
}

// The outline and handles of the selected image.
export function drawImageHandles(ctx, node, left) {
  const f = frame(node, left)
  ctx.save()
  ctx.translate(f.cx, f.cy)
  ctx.rotate(f.angle)
  ctx.strokeStyle = ACCENT
  ctx.lineWidth = 1.5
  ctx.strokeRect(-f.hw, -f.hh, f.hw * 2, f.hh * 2)
  ctx.beginPath()
  ctx.moveTo(0, -f.hh)
  ctx.lineTo(0, -f.hh - ROTATE_OFFSET)
  ctx.stroke()
  ctx.fillStyle = '#101010'
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      ctx.fillRect(sx * f.hw - 4, sy * f.hh - 4, 8, 8)
      ctx.strokeRect(sx * f.hw - 4, sy * f.hh - 4, 8, 8)
    }
  }
  ctx.beginPath()
  ctx.arc(0, -f.hh - ROTATE_OFFSET, 5, 0, Math.PI * 2)
  ctx.fillStyle = ACCENT
  ctx.fill()
  ctx.restore()
}

// The handle of the selected image at (x, y) (canvas px): { kind: 'rotate' },
// { kind: 'resize', sx, sy } (the corner, ±1 each way), { kind: 'move' }, or null.
export function imageHandleAt(node, left, x, y) {
  const f = frame(node, left)
  const at = toLocal(f, x, y)
  if (Math.hypot(at.x, at.y + f.hh + ROTATE_OFFSET) <= GRAB) return { kind: 'rotate' }
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      if (Math.abs(at.x - sx * f.hw) <= GRAB && Math.abs(at.y - sy * f.hh) <= GRAB) return { kind: 'resize', sx, sy }
    }
  }
  if (Math.abs(at.x) <= f.hw && Math.abs(at.y) <= f.hh) return { kind: 'move' }
  return null
}

// The cursor over a handle, the frame's rotation taken into account.
export function handleCursor(node, handle) {
  if (handle.kind === 'move') return MOVE_CURSOR
  if (handle.kind === 'rotate') return 'grab'
  // Corners: the direction from the centre, rotated, in steps of 45°.
  const angle = Math.atan2(handle.sy, handle.sx) + (node.rotation * Math.PI) / 180
  const step = Math.round(angle / (Math.PI / 4))
  return mod(step, 2) === 0 ? 'ew-resize' : mod(step, 4) === 1 ? 'nwse-resize' : 'nesw-resize'
}

const mod = (a, n) => ((a % n) + n) % n

// The image's placement after dragging `handle` from `start` to `now` (canvas
// px), from its placement `base` at the start. Resizing keeps the opposite
// corner in place, and the proportions unless `free`; rotation snaps to 15°
// steps when `snap`.
export function dragImage(base, handle, start, now, left, { free = false, snap = false } = {}) {
  const f = frame(base, left)
  if (handle.kind === 'move') {
    return {
      x: base.x + (now.x - start.x) / view.cell,
      y: base.y - (now.y - start.y) / rowHeight(),
    }
  }
  if (handle.kind === 'rotate') {
    let degrees = (Math.atan2(now.y - f.cy, now.x - f.cx) * 180) / Math.PI + 90
    if (snap) degrees = Math.round(degrees / SNAP) * SNAP
    degrees = mod(degrees + 180, 360) - 180
    return { rotation: Math.round(degrees * 10) / 10 }
  }
  const { sx, sy } = handle
  const opposite = { x: -sx * f.hw, y: -sy * f.hh }
  const at = toLocal(f, now.x, now.y)
  let w = Math.max(MIN_SIZE, (at.x - opposite.x) * sx)
  let h = Math.max(MIN_SIZE, (at.y - opposite.y) * sy)
  if (!free) {
    const scale = Math.max(w / (f.hw * 2), h / (f.hh * 2))
    w = f.hw * 2 * scale
    h = f.hh * 2 * scale
  }
  const centre = toScreen(f, opposite.x + (sx * w) / 2, opposite.y + (sy * h) / 2)
  return {
    x: (centre.x - left) / view.cell,
    y: rowPosition(centre.y),
    width: w / view.cell,
    height: h / rowHeight(),
  }
}

// Stores image files, then adds a layer for each (above the selected node),
// centred on `row`.
export async function addImageFiles(files, row) {
  for (const file of files) {
    try {
      const info = await addImage(file)
      const name = file.name.replace(/\.[^.]+$/, '') || 'image'
      store.commit(p => addImageLayer(p, info, name, WIDTH / 2, Math.max(0, row), ROW_RATIO))
    } catch (error) {
      alert(`Could not add ${file.name}: ${error.message}`)
    }
  }
}

// A picture of a node's grey values and transparency, its effects applied
// (for flattening an image or noise not dithered): one block of SUPERSAMPLE
// pixels square per stitch, so that, covering those stitches exactly, it is
// sampled back as is. Over `height` rows if it goes on indefinitely. Resolves
// to { key, rows } (null if empty).
export async function rasterize(node, height) {
  const { length, infinite } = fieldExtent(node)
  const rows = Math.min(MAX_ROWS, infinite ? Math.max(length, height) : length)
  if (!rows) return null
  const field = evaluateField(node, 0, rows - 1)
  const s = SUPERSAMPLE
  const canvas = document.createElement('canvas')
  canvas.width = WIDTH * s
  canvas.height = rows * s
  const ctx = canvas.getContext('2d')
  const pixels = ctx.createImageData(canvas.width, canvas.height)
  field.forEach(({ v, a }, row) => {
    const top = (rows - 1 - row) * s   // row 0 at the bottom
    for (let col = 0; col < WIDTH; col++) {
      const grey = Math.round(v[col] * 255)
      const alpha = Math.round(a[col] * 255)
      for (let y = top; y < top + s; y++) {
        for (let x = col * s; x < col * s + s; x++) {
          const i = (y * canvas.width + x) * 4
          pixels.data.set([grey, grey, grey, alpha], i)
        }
      }
    }
  })
  ctx.putImageData(pixels, 0, 0)
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'))
  const { key } = await addImage(blob)
  return { key, rows }
}
