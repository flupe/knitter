// The layer tree, and its evaluation into stitches.
//
// `p.layers` is a list of nodes, bottom first. A node is either:
//   - a layer { kind: 'layer', id, name, visible, effects, rows, background }
//   - a group { kind: 'group', id, name, visible, effects, children }: nodes
//     (bottom first) stacked, kept together (moved, hidden as one).
//   - an image { kind: 'image', id, name, visible, effects, image, x, y, width,
//     height, rotation, flipX, flipY, opacity }: a picture shown over the
//     grid, to draw over; it makes no stitches. `image` is its key in
//     images.js; x, y its centre (columns, rows), width and height in columns
//     and rows, rotation in degrees (clockwise, as shown).
//   - a noise { kind: 'noise', id, name, visible, effects, seed, scale,
//     octaves, stretch, contrast, seamless, offsetX, offsetY }: grey values
//     everywhere (see noiseRows); it makes no stitches, unless dithered.
//
// Images and noises are sources: only grey values, no stitches.
//
// Every node has `effects`, a chain applied to what it produces, first to
// last, each of them switched on or off (`enabled`):
//   - a repeat { kind: 'repeat', id, enabled, dx, dy, count, infinite, both }
//   - a mask { kind: 'mask', id, enabled, shape }
//   - a dither { kind: 'dither', id, enabled, method, level, invert }: turns
//     grey values (images, noise, and layers as black and white) into
//     stitches (see dither.js).
// Effects and nodes share one space of ids.
//
// A layer cell is a pattern stitch (its bit set in `rows`), a background
// stitch (set in `background`), or transparent (neither): nodes stack, each
// defined cell hiding what lies below it. Where no node defines a cell, it is
// background.
//
// Evaluated rows are cells { on, bg }: the pattern and background bits.
//
// A repeat stamps copies of its content along the vector (dx columns, dy rows,
// either way): copy k is the content moved by k × vector, columns wrapping.
// Copies k run 0 … count - 1 (and -(count - 1) … -1 too when `both`), or
// without bound when `infinite`. Where copies overlap, the one closest to the
// original (k = 0) is on top. The origin, shown in the editor, is the centre
// of the content's bounding box.
//
// A mask's shape: outside it, cells become transparent. Rows and columns are
// inclusive, 0-based:
//   - { kind: 'rows', bottom, top, invert }
//   - { kind: 'rect', bottom, top, left, right, invert }: columns wrap round
//     when left > right.
// Inverted, the shape keeps what lies outside instead.

import { mod, rotate } from './util.js'
import { dither, METHODS } from './dither.js'
import { sampleImage, imagesVersion } from './images.js'
import { noise2d } from './noise.js'
import { ROW_RATIO } from './view.js'

export const WIDTH = 24
const FULL = (1 << WIDTH) - 1
const EMPTY = Object.freeze({ on: 0, bg: 0 })

export const defined = cell => cell.on | cell.bg

// `upper` over `lower`.
export function over(lower, upper) {
  const hidden = ~defined(upper)
  return { on: (lower.on & hidden) | upper.on, bg: (lower.bg & hidden) | upper.bg }
}

// Effects

export const EFFECTS = ['repeat', 'mask', 'dither']

export function createRepeat(id, dy = 4) {
  return { kind: 'repeat', id, enabled: true, dx: 0, dy, count: 2, infinite: false, both: false }
}

export function createDither(id) {
  return { kind: 'dither', id, enabled: true, method: METHODS[0], level: 0.5, invert: false }
}

export function createMaskEffect(id, shape) {
  return { kind: 'mask', id, enabled: true, shape }
}

export function createGroup(id, children, effects = []) {
  return { kind: 'group', id, name: 'group', visible: true, effects, children }
}

export const isGroup = node => node.kind === 'group'
export const effectsOf = node => node.effects ?? []

// An effect by id: { effect, owner (its node), index (in the chain) }, or null.
export function findEffect(p, id) {
  for (const { node } of walk(p.layers)) {
    const index = effectsOf(node).findIndex(effect => effect.id === id)
    if (index >= 0) return { effect: node.effects[index], owner: node, index }
  }
  return null
}

// The effects applying to what a node produces, in order: its own, then its
// group's, and so on out. Each { effect, owner, index }.
export function effectSteps(p, id) {
  return pathTo(p, id).toReversed().flatMap(owner => effectsOf(owner).map((effect, index) => ({ effect, owner, index })))
}

// Tree walking

// Every node, depth first, with the list holding it and its parent (null at the top).
export function* walk(nodes, parent = null, depth = 0) {
  for (let index = 0; index < nodes.length; index++) {
    const node = nodes[index]
    yield { node, list: nodes, index, parent, depth }
    if (isGroup(node)) yield* walk(node.children, node, depth + 1)
  }
}

export function locate(p, id) {
  for (const entry of walk(p.layers)) {
    if (entry.node.id === id) return entry
  }
  return null
}

// The node and its ancestors, outermost first (for an effect, its node's).
export function pathTo(p, id) {
  const path = []
  const search = nodes => nodes.some(node => {
    path.push(node)
    if (node.id === id || effectsOf(node).some(effect => effect.id === id) || (isGroup(node) && search(node.children))) return true
    path.pop()
    return false
  })
  return search(p.layers) ? path : []
}

export function contains(node, id) {
  return node.id === id || (isGroup(node) && node.children.some(child => contains(child, id)))
}

// Geometry

// Bounding box of rows of bits: { bottom, top } (inclusive), and the shortest
// arc of columns covering them, { left, cols } (columns wrap), or null.
export function boundingBox(rows) {
  let bottom = -1
  let top = -1
  let mask = 0
  rows.forEach((bits, row) => {
    if (!bits) return
    if (bottom < 0) bottom = row
    top = row
    mask |= bits
  })
  if (bottom < 0) return null
  // The longest circular run of empty columns is outside the box.
  let gap = 0
  let gapEnd = 0
  for (let start = 0; start < WIDTH; start++) {
    let length = 0
    while (length < WIDTH && !((mask >> mod(start + length, WIDTH)) & 1)) length++
    if (length > gap) {
      gap = length
      gapEnd = start + length
    }
  }
  return { bottom, top, left: mod(gapEnd, WIDTH), cols: WIDTH - gap }
}

export function inBox(box, row, col) {
  return row >= box.bottom && row <= box.top && mod(col - box.left, WIDTH) < box.cols
}

// A repeat's content box (what its node produces before it) and origin
// (the box's centre), for the editor.
export function repeatInfo(p, id) {
  const found = findEffect(p, id)
  if (!found) return { box: null, origin: { row: 0, col: 0 } }
  return repeatBox(found.owner, found.index)
}

function repeatBox(owner, index) {
  // Images only make a box as a field.
  const box = boundingBox(produce(owner, CELLS, index).rows) ?? boundingBox(produce(owner, FIELD, index).rows)
  const origin = box
    ? { row: Math.floor((box.bottom + box.top) / 2), col: mod(box.left + Math.floor((box.cols - 1) / 2), WIDTH) }
    : { row: 0, col: 0 }
  return { box, origin }
}

// Masks

// The columns a mask lets through on a row.
export function maskBits(mask, row) {
  if (!mask) return FULL
  let bits = 0
  if (row >= mask.bottom && row <= mask.top) bits = mask.kind === 'rect' ? columnBits(mask.left, mask.right) : FULL
  return mask.invert ? ~bits & FULL : bits
}

// Columns left … right, wrapping round when left > right.
export function columnBits(left, right) {
  const upTo = col => (1 << (col + 1)) - 1   // columns 0 … col
  return left <= right
    ? upTo(right) & ~(upTo(left) - (1 << left))
    : (FULL & ~upTo(left - 1)) | upTo(right)
}

const inMask = (mask, row, col) => ((maskBits(mask, row) >> col) & 1) === 1

// Evaluation
//
// Nodes are evaluated in one of two domains, each a set of operations on a
// row of values:
//   - CELLS: { on, bg } bits (see above), what the design is made of;
//   - FIELD: { v, a }, grey values and opacities (see dither.js), what dither
//     groups turn into stitches. Layers count there as black (pattern
//     stitches), white (background ones) or transparent; images as their
//     picture, sampled per stitch.

const EMPTY_FIELD = Object.freeze({ v: new Float32Array(WIDTH), a: new Float32Array(WIDTH) })

const rotateArray = (values, shift) => {
  const out = new Float32Array(WIDTH)
  for (let col = 0; col < WIDTH; col++) out[mod(col + shift, WIDTH)] = values[col]
  return out
}

function cellToField({ on, bg }) {
  const v = new Float32Array(WIDTH)
  const a = new Float32Array(WIDTH)
  for (let col = 0; col < WIDTH; col++) {
    if ((on >> col) & 1) a[col] = 1
    else if ((bg >> col) & 1) {
      v[col] = 1
      a[col] = 1
    }
  }
  return { v, a }
}

const CELLS = {
  empty: EMPTY,
  over,
  rotate: (cell, shift) => ({ on: rotate(cell.on, shift, WIDTH), bg: rotate(cell.bg, shift, WIDTH) }),
  clip: (cell, bits) => ({ on: cell.on & bits, bg: cell.bg & bits }),
  defined,
  fromCells: get => get,
  source: node => ({ get: () => EMPTY, length: 0, infinite: node.kind === 'noise' }),
}

export const isSource = node => node.kind === 'image' || node.kind === 'noise'

const FIELD = {
  empty: EMPTY_FIELD,
  over(lower, upper) {
    const v = new Float32Array(WIDTH)
    const a = new Float32Array(WIDTH)
    for (let col = 0; col < WIDTH; col++) {
      const top = upper.a[col]
      const below = lower.a[col] * (1 - top)
      a[col] = top + below
      v[col] = a[col] > 0 ? (upper.v[col] * top + lower.v[col] * below) / a[col] : 0
    }
    return { v, a }
  },
  rotate: (row, shift) => ({ v: rotateArray(row.v, shift), a: rotateArray(row.a, shift) }),
  clip: (row, bits) => ({ v: row.v, a: row.a.map((alpha, col) => (bits >> col) & 1 ? alpha : 0) }),
  defined: row => row.a.reduce((bits, alpha, col) => alpha > 0 ? bits | (1 << col) : bits, 0),
  fromCells: get => row => cellToField(get(row)),
  source(node) {
    if (node.kind === 'noise') return { get: noiseRows(node), length: 0, infinite: true }
    const sample = sampleImage(node)
    return sample ? { get: row => sample.rows[row] ?? EMPTY_FIELD, length: sample.rows.length } : { get: () => EMPTY_FIELD, length: 0 }
  },
}

// A noise node's rows of grey values, opaque everywhere. Its features are `scale` stitches across, rounded so that a
// whole number of them goes round the columns (no seam), and as tall as wide
// on the fabric (rows being ROW_RATIO as tall as stitches are wide), times
// `stretch`. `contrast` spreads the values from the middle grey.
// `offsetX`, `offsetY` (stitches, rows) move it.
const noises = new Map()

function noiseRows(node) {
  const { seed, scale, octaves, stretch, contrast, offsetX, offsetY, seamless } = node
  const key = JSON.stringify([seed, scale, octaves, stretch, contrast, offsetX, offsetY, seamless])
  // Seamless: a whole number of features across, the scale rounded to fit.
  const period = seamless ? Math.max(1, Math.round(WIDTH / scale)) : 256
  const across = seamless ? WIDTH / period : scale
  const tall = (across * stretch) / ROW_RATIO
  let entry = noises.get(key)
  if (!entry) {
    if (noises.size > 16) noises.delete(noises.keys().next().value)
    entry = { rows: new Map(), value: noise2d({ seed, octaves, period }) }
    noises.set(key, entry)
  }
  const { rows, value } = entry
  return row => {
    if (row < 0) return EMPTY_FIELD
    let field = rows.get(row)
    if (!field) {
      const v = new Float32Array(WIDTH)
      for (let col = 0; col < WIDTH; col++) {
        const grey = value((col + 0.5 - offsetX) / across, (row + 0.5 - offsetY) / tall)
        v[col] = Math.max(0, Math.min(1, 0.5 + (grey - 0.5) * contrast))
      }
      field = { v, a: new Float32Array(WIDTH).fill(1) }
      rows.set(row, field)
    }
    return field
  }
}

function clip(mask, get, ops = CELLS) {
  if (!mask) return get
  return row => {
    const bits = maskBits(mask, row)
    if (bits === FULL) return get(row)
    if (!bits) return ops.empty
    return ops.clip(get(row), bits)
  }
}

// The copies of a repeat, in stacking order (bottom first: farthest from the original).
function copies(repeat) {
  const { count, infinite, both, dx, dy } = repeat
  let high = infinite ? Infinity : count - 1
  if (dy === 0) {
    // Horizontally, only a full turn of distinct shifts matters.
    high = Math.min(high, dx === 0 ? 0 : WIDTH - 1)
  }
  return { low: both ? -high : 0, high }
}

// The copies k showing a row: those putting it within the content's rows.
function copiesAt(repeat, box, row) {
  const { low, high } = copies(repeat)
  let from = low
  let to = high
  if (repeat.dy !== 0) {
    const a = (row - box.top) / repeat.dy
    const b = (row - box.bottom) / repeat.dy
    from = Math.max(from, Math.ceil(Math.min(a, b)))
    to = Math.min(to, Math.floor(Math.max(a, b)))
  }
  const list = []
  for (let k = from; k <= to; k++) list.push(k)
  // Farthest first, so that the closest ends on top.
  return list.sort((a, b) => Math.abs(b) - Math.abs(a) || a - b)
}

// Wraps a row getter with a repeat, its content spanning `box`.
function applyRepeat(source, repeat, box, ops = CELLS) {
  if (!box || (repeat.dx === 0 && repeat.dy === 0)) return source
  return row => {
    let value = ops.empty
    for (const k of copiesAt(repeat, box, row)) {
      value = ops.over(value, ops.rotate(source(row - k * repeat.dy), k * repeat.dx))
    }
    return value
  }
}

// What a node produces in a domain: `get(row)`; `rows`, the defined bits of
// its finite extent (for extents and bounding boxes), an infinite repeat
// counting for one copy; and `infinite`, whether it goes on upwards (an
// infinite repeat not clipped to rows by a mask). Its effects are applied,
// the first `upTo` of them.
function produce(node, ops = CELLS, upTo = Infinity) {
  let result = base(node, ops)
  const effects = effectsOf(node)
  for (let index = 0; index < Math.min(upTo, effects.length); index++) {
    if (effects[index].enabled) result = applyEffect(node, index, result, ops)
  }
  return result
}

const finish = (ops, get, length, infinite) => ({ get, infinite, rows: trimmed(Array.from({ length }, (_, row) => ops.defined(get(row)))) })

// What a node produces before its effects.
function base(node, ops) {
  if (isSource(node)) {
    const { get, length, infinite = false } = ops.source(node)
    return finish(ops, get, length, infinite)
  }
  if (node.kind === 'layer') {
    const get = row => ({ on: node.rows[row] ?? 0, bg: node.background[row] ?? 0 })
    return finish(ops, ops.fromCells(get), Math.max(node.rows.length, node.background.length), false)
  }
  return stack(node.children, ops)
}

// A node's effect `index`, applied to `inner` (what comes before it).
function applyEffect(node, index, inner, ops) {
  const effect = node.effects[index]
  if (effect.kind === 'dither') {
    // Infinite content (a noise…) is dithered up to the rows being evaluated,
    // and counts for at least INFINITE_ROWS in the design's extent.
    const cells = ditherCells(node, index)
    const extent = inner.infinite ? Math.max(inner.rows.length, INFINITE_ROWS) : cells.length
    return finish(ops, ops.fromCells(row => cells[row] ?? EMPTY), extent, inner.infinite)
  }
  if (effect.kind === 'mask') {
    const { shape } = effect
    const get = clip(shape, inner.get, ops)
    if (shape.invert) return finish(ops, get, inner.rows.length, inner.infinite)
    return finish(ops, get, inner.infinite ? shape.top + 1 : Math.min(inner.rows.length, shape.top + 1), false)
  }
  const box = boundingBox(inner.rows)
  const get = applyRepeat(inner.get, effect, box, ops)
  if (!box) return finish(ops, get, 0, false)
  const { low, high } = copies(effect)
  const reach = effect.infinite ? 0 : Math.max(0, high * effect.dy, low * effect.dy)
  return finish(ops, get, box.top + 1 + reach, inner.infinite || effect.infinite)
}

function stack(nodes, ops = CELLS) {
  const parts = nodes.filter(node => node.visible).map(node => produce(node, ops))
  const length = Math.max(0, ...parts.map(part => part.rows.length))
  const get = row => parts.reduce((value, part) => ops.over(value, part.get(row)), ops.empty)
  return { get, infinite: parts.some(part => part.infinite), rows: trimmed(Array.from({ length }, (_, row) => ops.defined(get(row)))) }
}

// The stitches of a node's dither effect `index`: the field the node produces
// before it, dithered over its finite extent, or, infinite, at least the rows
// being evaluated.
// Remembered, the whole field being needed at once.
const dithered = new Map()
const DITHER_MEMORY = 32
const INFINITE_ROWS = 48
let evaluated = INFINITE_ROWS   // rows being evaluated (the card's), for infinite content

function ditherCells(node, index) {
  const inner = produce(node, FIELD, index)
  const length = inner.infinite ? Math.max(inner.rows.length, evaluated) : inner.rows.length
  const key = `${imagesVersion()} ${length} ${index} ${JSON.stringify(node)}`
  let cells = dithered.get(key)
  if (!cells) {
    const field = Array.from({ length }, (_, row) => inner.get(row))
    cells = dither(field, node.effects[index])
    if (dithered.size >= DITHER_MEMORY) dithered.delete(dithered.keys().next().value)
  }
  dithered.delete(key)
  dithered.set(key, cells)
  return cells
}

function trimmed(rows) {
  let top = rows.length
  while (top > 0 && !rows[top - 1]) top--
  return top === rows.length ? rows : rows.slice(0, top)
}

const evaluate = (get, height) => Array.from({ length: Math.max(0, height) }, (_, row) => get(row))

// The rows the visible nodes span, infinite repeats counting for one copy.
export function designExtent(p) {
  return stack(p.layers).rows.length
}

// The design over rows [0, height): the pattern bits of the stacked nodes.
export function composite(p, height = designExtent(p)) {
  evaluated = Math.max(height, INFINITE_ROWS)
  const { get } = stack(p.layers)
  return evaluate(row => get(row).on, height)
}

// The cells a node contributes (through the effects of the groups holding
// it), over rows [0, height). Dithered, what a node contributes cannot be told
// apart from the rest of its group: the group's output counts as a whole.
//
// For an effect: what its node produces up to it, the effects after it (and
// its groups') left out.
export function contribution(p, id, height) {
  evaluated = Math.max(height, INFINITE_ROWS)
  const found = findEffect(p, id)
  if (found) return evaluate(produce(found.owner, CELLS, found.index + 1).get, height)
  const path = pathTo(p, id)
  if (!path.length) return []
  let get = produce(path.at(-1)).get
  for (const owner of path.slice(0, -1).toReversed()) {
    const effects = effectsOf(owner)
    const dithered = effects.findLastIndex(effect => effect.kind === 'dither' && effect.enabled)
    if (dithered >= 0) get = produce(owner, CELLS, dithered + 1).get
    for (let index = dithered + 1; index < effects.length; index++) {
      const effect = effects[index]
      if (!effect.enabled) continue
      if (effect.kind === 'mask') get = clip(effect.shape, get)
      else if (effect.kind === 'repeat') get = applyRepeat(get, effect, boundingBox(produce(owner, CELLS, index).rows))
    }
  }
  return evaluate(get, height)
}

// A node's cells on its own (with its effects, unless `effects` is false), over rows [0, height).
export function evaluateNode(node, height, effects = true) {
  evaluated = Math.max(height, INFINITE_ROWS)
  return evaluate(produce(node, CELLS, effects ? Infinity : 0).get, height)
}

// A node's grey values on its own (with its effects, unless `effects` is false), over rows [from, to].
export function evaluateField(node, from, to, effects = true) {
  const { get } = produce(node, FIELD, effects ? Infinity : 0)
  return Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => get(from + i))
}

// How many rows a node's grey values (its effects applied) take, and whether
// they go on indefinitely (noise, infinite repeats).
export function fieldExtent(node) {
  const { rows, infinite } = produce(node, FIELD)
  return { length: rows.length, infinite }
}

// What a node produces before its effect `upTo` (all of them by default):
// its defined bits, infinite repeats counting for one copy.
export const finiteRows = (node, upTo = Infinity) => produce(node, CELLS, upTo).rows

// The copies k a repeat makes (k = 0 is the original), within `limit` either way.
function copyIndices(repeat, limit) {
  const { low, high } = copies(repeat)
  return { low: Math.max(low, -limit), high: Math.min(high, limit) }
}

// Column distance, the shortest way round.
const colDistance = (a, b) => mod(a - b + WIDTH / 2, WIDTH) - WIDTH / 2

// The cell of a layer a design cell comes from, through the repeats applying
// to it up to the effect `viaId` (none if null): where drawing lands. From
// the outermost in, each repeat brings the cell back by the copy that puts it
// closest to the box of what that repeat repeats (inside it if any copy
// does), ties going to the copy nearest the original, then to the box's
// centre: like a modulo.
export function sourceCell(p, id, row, col, viaId = null) {
  const steps = effectSteps(p, id)
  const upTo = steps.findIndex(step => step.effect.id === viaId)
  for (const { effect: repeat, owner, index } of steps.slice(0, upTo + 1).toReversed()) {
    if (repeat.kind !== 'repeat' || !repeat.enabled || (repeat.dx === 0 && repeat.dy === 0)) continue
    const { box, origin } = repeatBox(owner, index)
    if (!box) continue
    // Around the copies the row alone points to (all of them, horizontally).
    const guess = repeat.dy ? Math.round((row - origin.row) / repeat.dy) : 0
    const { low, high } = copyIndices(repeat, Infinity)
    let best = 0
    let bestCost = null
    for (let k = Math.max(low, guess - WIDTH); k <= Math.min(high, guess + WIDTH); k++) {
      const r = row - k * repeat.dy
      // Below the first row, nothing can be drawn.
      if (r < 0 && k !== 0) continue
      const c = mod(col - k * repeat.dx, WIDTH)
      const dr = Math.max(0, box.bottom - r, r - box.top)
      // Columns outside the box's arc: to its nearer end, the short way round.
      const past = mod(c - box.left, WIDTH)
      const dc = past < box.cols ? 0 : Math.min(past - box.cols + 1, WIDTH - past)
      const centre = (r - origin.row) ** 2 + colDistance(c, origin.col) ** 2
      const cost = [dr * dr + dc * dc, Math.abs(k), centre]
      if (!bestCost || cost[0] < bestCost[0] || (cost[0] === bestCost[0] && (cost[1] < bestCost[1] || (cost[1] === bestCost[1] && cost[2] < bestCost[2])))) {
        best = k
        bestCost = cost
      }
    }
    row -= best * repeat.dy
    col = mod(col - best * repeat.dx, WIDTH)
  }
  return { row, col }
}

// Where a cell of a layer shows in the design: its position in every copy
// made by the repeats applying to it (up to the effect `upToId`, if given),
// for rows [from, to], masks permitting.
export function cellCopies(p, id, row, col, from, to, upToId = null) {
  let cells = [{ row, col }]
  const steps = effectSteps(p, id)
  const upTo = steps.findIndex(step => step.effect.id === upToId)
  for (const { effect: repeat, owner, index } of upTo < 0 ? steps : steps.slice(0, upTo + 1)) {
    if (!repeat.enabled || repeat.kind === 'dither') continue
    if (repeat.kind === 'mask') {
      cells = cells.filter(cell => inMask(repeat.shape, cell.row, cell.col))
      continue
    }
    if ((repeat.dx === 0 && repeat.dy === 0) || !boundingBox(produce(owner, CELLS, index).rows)) continue
    const next = []
    for (const cell of cells) {
      let { low, high } = copyIndices(repeat, WIDTH * 40)
      if (repeat.dy > 0) {
        low = Math.max(low, Math.ceil((from - cell.row) / repeat.dy))
        high = Math.min(high, Math.floor((to - cell.row) / repeat.dy))
      } else if (repeat.dy < 0) {
        low = Math.max(low, Math.ceil((cell.row - to) / -repeat.dy))
        high = Math.min(high, Math.floor((cell.row - from) / -repeat.dy))
      }
      for (let k = low; k <= high && next.length < MAX_CELL_COPIES; k++) {
        next.push({ row: cell.row + k * repeat.dy, col: mod(cell.col + k * repeat.dx, WIDTH) })
      }
    }
    cells = next
  }
  return cells.filter(cell => cell.row >= from && cell.row <= to)
}

const MAX_CELL_COPIES = 2000
