// The pattern document, and pure helpers operating on it.
//
// Rows are stored bottom-up (row 0 is knitted first), each as a bitmask:
// bit c set means column c is "on" (punched, knitted with the row's pattern yarn).
//
// The stitches live in a tree of layers and groups, each with a chain of
// effects (see layertree.js); the design is the union of the visible nodes.
// `active` is the id of the node or effect being edited (only layers take
// stitches).
//
// Yarns are assigned per row through a pair { off, on } of yarn ids: the global
// `pair`, overridden by `chunks` ({ start, end, off, on }, end exclusive), which
// are kept disjoint.

import { letter, mod, rotate } from './util.js'
import { METHODS } from './dither.js'
import { WIDTH, composite, evaluateNode, finiteRows, createRepeat, createMaskEffect, createDither, createGroup, isGroup, isSource, effectsOf, findEffect, boundingBox, walk, locate, pathTo, contains, over } from './layertree.js'

export { WIDTH, rotate }

const PALETTE = [
  '#ece6d6', '#27466b', '#b4502f', '#d6a22e', '#3f6b4a',
  '#6d3f6b', '#3a3a3a', '#7fb0d4', '#d58a94', '#8a6a4a',
]

export function createPattern() {
  return {
    version: 4,
    name: '',
    width: WIDTH,
    layers: [{ kind: 'layer', id: 1, name: 'layer 1', visible: true, effects: [], rows: [], background: [] }],
    active: 1,
    yarns: PALETTE.slice(0, 4).map((color, index) => ({ id: index + 1, color, label: letter(index) })),
    pair: { off: 1, on: 2 },
    chunks: [],
    options: {
      doubleJacquard: false,
      interleave: false,
      loop: true,
      roundEven: false,
      labelOffset: 4,
      padRows: 0,
      minRows: 0,
      exportLabels: true,
      showRepeats: false,
      repeats: 2,
    },
  }
}

// Coerces anything (a stored or imported document) into a valid pattern.
export function normalize(data) {
  const base = createPattern()
  if (!data || typeof data !== 'object') return base

  const mask = (1 << base.width) - 1
  const yarns = Array.isArray(data.yarns) && data.yarns.length >= 2
    ? data.yarns.map((yarn, index) => ({
      id: Number(yarn.id),
      color: String(yarn.color),
      label: String(yarn.label ?? letter(index)),
    }))
    : base.yarns
  const ids = new Set(yarns.map(yarn => yarn.id))
  const isPair = pair => pair && ids.has(pair.off) && ids.has(pair.on)
  const isSpan = chunk => Number.isInteger(chunk.start) && Number.isInteger(chunk.end) && chunk.start >= 0 && chunk.end > chunk.start

  const options = { ...base.options }
  for (const key of Object.keys(options)) {
    if (typeof data.options?.[key] === typeof options[key]) options[key] = data.options[key]
  }

  const toRows = rows => Array.isArray(rows) ? rows.map(bits => (bits | 0) & mask) : []
  const int = (value, fallback, min) => Number.isInteger(value) ? Math.max(min, value) : fallback
  // Effects (see layertree.js), or null.
  const effect = data => {
    if (!data || typeof data !== 'object') return null
    const id = Number(data.id) || 0
    const enabled = data.enabled !== false
    if (data.kind === 'repeat') {
      return {
        ...createRepeat(id, int(data.dy, 0, -Infinity)),
        enabled,
        dx: Math.max(-(WIDTH - 1), Math.min(WIDTH - 1, int(data.dx, 0, -Infinity))),
        count: int(data.count, 2, 1),
        infinite: Boolean(data.infinite),
        both: Boolean(data.both),
      }
    }
    if (data.kind === 'mask') {
      return { ...createMaskEffect(id, toMask(data.shape) ?? { kind: 'rows', bottom: 0, top: 23, invert: false }), enabled }
    }
    if (data.kind === 'dither') {
      return {
        ...createDither(id),
        enabled,
        method: METHODS.includes(data.method) ? data.method : METHODS[0],
        level: Number.isFinite(data.level) ? Math.max(0, Math.min(1, data.level)) : 0.5,
        invert: Boolean(data.invert),
      }
    }
    return null
  }
  const children = data => (Array.isArray(data.children) ? data.children : []).map(node).filter(Boolean)
  const node = (data, index) => {
    const result = bareNode(data, index)
    if (!result) return null
    result.effects = [...(Array.isArray(data.effects) ? data.effects.map(effect).filter(Boolean) : []), ...(result.effects ?? [])]
    // Masks were briefly a property of any node.
    const shape = !['mask', 'repeat', 'dither'].includes(data.kind) && toMask(data.mask)
    if (shape) result.effects.push(createMaskEffect(0, shape))
    return result
  }
  // Repeats, masks and dither groups were nodes holding others (before
  // version 4): now an effect of the node they held, or of a group of them.
  const effectGroup = data => {
    // Its id goes to the effect, or to the group taking its place.
    const held = children(data)
    const added = effect({ ...data, id: held.length === 1 ? data.id : 0 })
    if (!held.length) return null
    if (held.length === 1) {
      const [only] = held
      only.effects.push(added)
      only.visible = only.visible && data.visible !== false
      return only
    }
    return {
      ...createGroup(Number(data.id) || 0, held, [added]),
      name: typeof data.name === 'string' ? data.name : data.kind,
      visible: data.visible !== false,
    }
  }
  const bareNode = (data, index) => {
    if (!data || typeof data !== 'object') return null
    if (['repeat', 'mask', 'dither'].includes(data.kind)) return effectGroup(data)
    if (data.kind === 'image') {
      if (typeof data.image !== 'string') return null
      const number = (value, fallback, min = -Infinity, max = Infinity) => Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback
      return {
        kind: 'image',
        id: Number(data.id) || 0,
        name: typeof data.name === 'string' ? data.name : 'image',
        visible: data.visible !== false,
        image: data.image,
        x: number(data.x, WIDTH / 2),
        y: number(data.y, 12),
        width: number(data.width, WIDTH, 0.5, 9999),
        height: number(data.height, 24, 0.5, 9999),
        rotation: number(data.rotation, 0, -360, 360),
        flipX: Boolean(data.flipX),
        flipY: Boolean(data.flipY),
        opacity: number(data.opacity, 0.5, 0, 1),
      }
    }
    if (data.kind === 'noise') {
      const int = (value, fallback, min, max) => Number.isInteger(value) ? Math.max(min, Math.min(max, value)) : fallback
      const number = (value, fallback, min, max) => Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback
      const noise = {
        ...createNoise(Number(data.id) || 0),
        name: typeof data.name === 'string' ? data.name : 'noise',
        visible: data.visible !== false,
        seed: int(data.seed, 1, 0, 999999),
        scale: number(data.scale, 6, 1, MAX_SCALE),
        octaves: int(data.octaves, 2, 1, 6),
        stretch: number(data.stretch, 1, 0.1, 10),
        contrast: number(data.contrast, 2, 0.1, 10),
        seamless: data.seamless !== false,
        offsetX: number(data.offsetX, 0, -1e6, 1e6),
        offsetY: number(data.offsetY, 0, -1e6, 1e6),
      }
      // Noises briefly had their own rows: now a mask.
      if (!Number.isInteger(data.bottom) && !Number.isInteger(data.top)) return noise
      const [bottom, top] = [int(data.bottom, 0, 0, MAX_ROW), int(data.top, 47, 0, MAX_ROW)].sort((a, b) => a - b)
      noise.effects = [createMaskEffect(0, { kind: 'rows', bottom, top, invert: false })]
      return noise
    }
    if (data.kind === 'group') {
      return {
        ...createGroup(Number(data.id) || 0, children(data)),
        name: typeof data.name === 'string' ? data.name : 'group',
        visible: data.visible !== false,
      }
    }
    const layer = {
      kind: 'layer',
      id: Number(data.id) || 0,
      name: typeof data.name === 'string' ? data.name : `layer ${index + 1}`,
      visible: data.visible !== false,
      rows: toRows(data.rows),
      background: [],
    }
    // Pattern stitches win over background ones on the same cell.
    layer.background = toRows(data.background).map((bits, row) => bits & ~(layer.rows[row] ?? 0))
    trimLayer(layer)
    // Version 2: repeat modifiers on layers, now repeat effects.
    layer.effects = (Array.isArray(data.modifiers) ? data.modifiers : [])
      .filter(modifier => modifier?.type === 'repeat' && modifier.enabled !== false)
      .map(modifier => effect({ ...modifier, kind: 'repeat', id: 0 }))
    return layer
  }
  // Version 1 had a single `rows` array.
  const layers = (Array.isArray(data.layers) ? data.layers : [{ rows: data.rows }]).map(node).filter(Boolean)
  if (!layers.some(layer => [...walk([layer])].some(entry => entry.node.kind === 'layer'))) {
    layers.push({ ...base.layers[0], id: 0 })
  }
  // Nodes and effects: one space of ids.
  const items = [...walk(layers)].flatMap(({ node }) => [node, ...node.effects])
  const seen = new Set()
  let next = Math.max(0, ...items.map(item => item.id)) + 1
  for (const item of items) {
    if (!item.id || seen.has(item.id)) item.id = next++
    seen.add(item.id)
  }

  return {
    version: 4,
    name: typeof data.name === 'string' ? data.name : '',
    width: base.width,
    layers,
    active: seen.has(data.active) ? data.active : layers.at(-1).id,
    yarns,
    pair: isPair(data.pair) ? { off: data.pair.off, on: data.pair.on } : { off: yarns[0].id, on: yarns[1].id },
    chunks: (Array.isArray(data.chunks) ? data.chunks : [])
      .filter(chunk => isPair(chunk) && isSpan(chunk))
      .map(({ start, end, off, on }) => ({ start, end, off, on }))
      .sort((a, b) => a.start - b.start),
    options,
  }
}

// A clipping mask (see layertree.js), or null.
export function toMask(data) {
  if (!data || typeof data !== 'object' || !['rows', 'rect'].includes(data.kind)) return null
  const row = value => Number.isInteger(value) ? Math.max(0, Math.min(MAX_ROW, value)) : 0
  const col = value => Number.isInteger(value) ? Math.max(0, Math.min(WIDTH - 1, value)) : 0
  const [bottom, top] = [row(data.bottom), row(data.top)].sort((a, b) => a - b)
  const mask = { kind: data.kind, bottom, top, invert: Boolean(data.invert) }
  if (data.kind === 'rect') {
    mask.left = col(data.left)
    mask.right = Number.isInteger(data.right) ? col(data.right) : WIDTH - 1
  }
  return mask
}

export const MAX_ROW = 9999
export const MAX_SCALE = 96   // a noise's largest features, in stitches

// A mask shape of a kind ('rows' or 'rect') around stitches (rows of bits; or
// rows [bottom, top] if none), keeping what an old shape had in common.
export function createMask(kind, rows, bottom, top, old = null) {
  const box = boundingBox(rows)
  const mask = old
    ? { kind, bottom: old.bottom, top: old.top, invert: old.invert }
    : { kind, bottom: box?.bottom ?? bottom, top: box?.top ?? top, invert: false }
  if (kind === 'rect') {
    mask.left = old?.left ?? (box ? box.left : 0)
    mask.right = old?.right ?? (box ? mod(box.left + box.cols - 1, WIDTH) : WIDTH - 1)
  }
  return mask
}

// Layers

export { composite }

// The active node: the one selected, or the one whose effect is selected.
export function activeNode(p) {
  return locate(p, p.active)?.node ?? findEffect(p, p.active)?.owner ?? p.layers.at(-1)
}

// The active effect, if one is selected, or null.
export function activeEffect(p) {
  return findEffect(p, p.active)?.effect ?? null
}

// The active node, if a layer (repeats take no stitches).
export function activeLayer(p) {
  const node = activeNode(p)
  return node.kind === 'layer' ? node : null
}

// The active layer, made visible with the repeats holding it: editing an
// invisible layer would go unseen.
export function editableLayer(p) {
  const layer = activeLayer(p)
  return layer && editableNode(p, layer.id)
}

// A node, made visible with the repeats holding it.
export function editableNode(p, id) {
  const path = pathTo(p, id)
  for (const node of path) node.visible = true
  return path.at(-1) ?? null
}

const nodes = p => [...walk(p.layers)].map(entry => entry.node)
const nextId = p => Math.max(0, ...nodes(p).flatMap(node => [node.id, ...effectsOf(node).map(effect => effect.id)])) + 1

function nextLayerName(p) {
  const names = new Set(nodes(p).map(node => node.name))
  let index = nodes(p).filter(node => node.kind === 'layer').length + 1
  while (names.has(`layer ${index}`)) index++
  return `layer ${index}`
}

// Inserts a node above the active one (in the same list), and makes it active.
function insertAbove(p, node) {
  const at = locate(p, activeNode(p).id)
  if (at) at.list.splice(at.index + 1, 0, node)
  else p.layers.push(node)
  p.active = node.id
  return node
}

export function addLayer(p, rows = [], background = [], name = nextLayerName(p)) {
  return insertAbove(p, { kind: 'layer', id: nextId(p), name, visible: true, effects: [], rows, background })
}

// Duplicates the active node (above it), or effect (after it).
export function duplicateLayer(p) {
  const found = findEffect(p, p.active)
  let id = nextId(p)
  if (found) {
    const copy = { ...structuredClone(found.effect), id }
    found.owner.effects.splice(found.index + 1, 0, copy)
    p.active = copy.id
    return
  }
  const copy = structuredClone(activeNode(p))
  for (const { node } of walk([copy])) {
    node.id = id++
    for (const effect of node.effects) effect.id = id++
  }
  copy.name = `${copy.name} copy`
  insertAbove(p, copy)
}

export function createNoise(id) {
  return {
    kind: 'noise', id, name: 'noise', visible: true, effects: [],
    seed: 1 + Math.floor(Math.random() * 9999), scale: 6, octaves: 2, stretch: 1, contrast: 2, seamless: true, offsetX: 0, offsetY: 0,
  }
}

// A noise layer above the active node, covering everything; with a
// selection ({ start, end (exclusive), left, cols }), masked to it. The
// noise is made active.
export function addNoiseLayer(p, selection = null) {
  const id = nextId(p)
  const noise = createNoise(id)
  if (selection) {
    noise.effects.push(createMaskEffect(id + 1, {
      kind: 'rect', bottom: selection.start, top: selection.end - 1,
      left: mod(selection.left, WIDTH), right: mod(selection.left + selection.cols - 1, WIDTH), invert: false,
    }))
  }
  return insertAbove(p, noise)
}

// An image layer above the active node, `width` columns wide (its height
// keeping the picture's proportions, rows being shorter than columns are
// wide), centred on (x, y).
export function addImageLayer(p, { key, width: pixelWidth, height: pixelHeight }, name, x, y, rowRatio) {
  const width = WIDTH
  const height = Math.max(0.5, width * (pixelHeight / pixelWidth) / rowRatio)
  return insertAbove(p, {
    kind: 'image', id: nextId(p), name, visible: true, effects: [], image: key,
    x, y: Math.max(y, height / 2), width, height, rotation: 0, flipX: false, flipY: false, opacity: 0.5,
  })
}

export const layerCount = p => nodes(p).filter(node => node.kind === 'layer').length

// Removes the active effect, or node, as long as a layer remains.
export function canRemove(p) {
  if (activeEffect(p)) return true
  const node = activeNode(p)
  const removed = [...walk([node])].filter(entry => entry.node.kind === 'layer').length
  return layerCount(p) - removed >= 1
}

export function removeLayer(p) {
  if (!canRemove(p)) return
  const found = findEffect(p, p.active)
  if (found) {
    found.owner.effects.splice(found.index, 1)
    p.active = (found.owner.effects[found.index - 1] ?? found.owner).id
    return
  }
  const { list, index, parent } = locate(p, activeNode(p).id)
  list.splice(index, 1)
  p.active = (list[Math.max(0, index - 1)] ?? parent ?? p.layers.at(-1)).id
}

// Moves a node into `parentId`'s children (null: the top level), at `index`
// (0: bottom), counted once the node is out of the way.
export function moveNode(p, id, parentId, index) {
  const from = locate(p, id)
  if (!from) return
  if (parentId != null && contains(from.node, parentId)) return
  from.list.splice(from.index, 1)
  const list = parentId == null ? p.layers : locate(p, parentId).node.children
  list.splice(Math.max(0, Math.min(index, list.length)), 0, from.node)
}

// Moves an effect into a node's chain, at `index` (0: applied first),
// counted once the effect is out of the way.
export function moveEffect(p, id, ownerId, index) {
  const from = findEffect(p, id)
  const owner = locate(p, ownerId)?.node
  if (!from || !owner) return
  from.owner.effects.splice(from.index, 1)
  owner.effects.splice(Math.max(0, Math.min(index, owner.effects.length)), 0, from.effect)
}

// The node below the active one, if a layer it can be merged into (with no
// effects of its own, which would apply to the merged stitches).
export function canMergeDown(p) {
  if (activeEffect(p)) return false
  const { list, index, node } = locate(p, activeNode(p).id)
  return !isSource(node) && index > 0 && list[index - 1].kind === 'layer' && !list[index - 1].effects.length
}

// Merges the active node into the layer below it; a repeat merges what it
// produces over `height` rows (the card's).
export function mergeDown(p, height) {
  if (!canMergeDown(p)) return
  const { list, index, node: top } = locate(p, activeNode(p).id)
  const below = list[index - 1]
  const cells = top.kind === 'layer'
    ? evaluateNode(top, Math.max(top.rows.length, top.background.length))
    : evaluateNode(top, height)
  list.splice(index, 1)
  cells.forEach((cell, row) => putCells(below, row, over(cellsAt(below, row), cell)))
  trimLayer(below)
  below.visible = below.visible || top.visible
  p.active = below.id
}

// Whether the selected node (or the node of the selected effect) can be
// flattened: a group, or a node with effects.
export function canFlatten(p) {
  const node = activeNode(p)
  return isGroup(node) || node.effects.length > 0
}

// Whether flattening the selected node makes a picture (see replaceWithImage):
// an image or noise not dithered, being grey values, not stitches.
export function flattensToImage(p) {
  const node = activeNode(p)
  return isSource(node) && !node.effects.some(effect => effect.kind === 'dither' && effect.enabled)
}

// Flattening an image or noise not dithered: node `id` replaced by a picture
// of what it shows (stored as `key`, one block per stitch over `rows` rows,
// see rasterize in imageview.js), placed to cover exactly those stitches.
export function replaceWithImage(p, id, key, rows) {
  const found = locate(p, id)
  if (!found) return
  const { list, index, node } = found
  list[index] = {
    kind: 'image', id, name: node.name, visible: node.visible, effects: [], image: key,
    x: WIDTH / 2, y: rows / 2, width: WIDTH, height: rows, rotation: 0, flipX: false, flipY: false,
    opacity: node.opacity ?? 0.5,
  }
  p.active = id
}

// Replaces the selected node (or the node of the selected effect) by a plain
// layer of what it produces, its effects applied (disabled ones dropped), at
// the same place, with the same id, name and visibility. Infinite content is
// kept over `height` rows (the card's). Its groups' effects still apply.
export function flatten(p, height) {
  if (!canFlatten(p) || flattensToImage(p)) return
  const { list, index, node } = locate(p, activeNode(p).id)
  const cells = evaluateNode(node, Math.max(finiteRows(node).length, height))
  const layer = { kind: 'layer', id: node.id, name: node.name, visible: node.visible, effects: [], rows: [], background: [] }
  cells.forEach((cell, row) => putCells(layer, row, cell))
  trimLayer(layer)
  list[index] = layer
  p.active = layer.id
}

// Adds an effect of a kind to the active node's chain: after the active
// effect, or last. Made active.
export function addEffect(p, kind) {
  const node = activeNode(p)
  const selected = findEffect(p, p.active)
  const index = selected ? selected.index + 1 : node.effects.length
  const id = nextId(p)
  // What the node produces before the effect, to fit it.
  const rows = finiteRows(node, index)
  let effect
  if (kind === 'repeat') {
    const box = boundingBox(rows)
    effect = createRepeat(id, box ? box.top - box.bottom + 1 : 4)
  } else if (kind === 'mask') {
    effect = createMaskEffect(id, createMask('rows', rows, 0, 23))
  } else {
    effect = createDither(id)
  }
  node.effects.splice(index, 0, effect)
  p.active = id
  return effect
}

// Puts the active node in a new plain group, and makes the group active.
export function wrapInGroup(p) {
  const { list, index, node } = locate(p, activeNode(p).id)
  const group = createGroup(nextId(p), [node])
  list.splice(index, 1, group)
  p.active = group.id
}

// Replaces the active group with its children, if it has no effects (which
// apply to its children together).
export const canUngroup = p => !activeEffect(p) && isGroup(activeNode(p)) && !activeNode(p).effects.length

export function ungroup(p) {
  if (!canUngroup(p)) return
  const { list, index, node } = locate(p, activeNode(p).id)
  list.splice(index, 1, ...node.children)
  p.active = (node.children.at(-1) ?? list[Math.max(0, index - 1)] ?? p.layers.at(-1)).id
}

// The layers in a node (itself, if a layer).
export const layersIn = node => [...walk([node])].map(entry => entry.node).filter(child => child.kind === 'layer')

// The lowest row holding a stitch in a node's layers, a mask's shape or an
// image's centre (-1 if none).
export function lowestRow(node) {
  const nodes = [...walk([node])].map(entry => entry.node)
  const rows = [
    ...layersIn(node).map(layer => definedRows(layer).findIndex(bits => bits !== 0)),
    ...nodes.flatMap(child => child.effects).filter(effect => effect.kind === 'mask').map(mask => mask.shape.bottom),
    // An image can hang below row 0, its centre not.
    ...nodes.filter(child => child.kind === 'image').map(image => Math.floor(image.y)),
  ].filter(row => row >= 0)
  // A noise goes on in every direction: it can always move.
  if (!rows.length) return nodes.some(child => child.kind === 'noise') ? Infinity : -1
  return Math.min(...rows)
}

// What moving a node moves: its layers' cells and its masks' shapes, saved
// so that a drag always moves them from where they started.
export function movable(node) {
  return [...walk([node])].map(entry => entry.node).flatMap(child => {
    const masks = child.effects.filter(effect => effect.kind === 'mask').map(mask => ({ id: mask.id, shape: { ...mask.shape } }))
    if (child.kind === 'layer') return [{ id: child.id, rows: child.rows.slice(), background: child.background.slice() }, ...masks]
    if (child.kind === 'image') return [{ id: child.id, at: { x: child.x, y: child.y } }, ...masks]
    if (child.kind === 'noise') return [{ id: child.id, noise: { offsetX: child.offsetX, offsetY: child.offsetY } }, ...masks]
    return masks
  })
}

// Puts back what `movable` saved, moved by (dx, dy) (dy within lowestRow).
export function placeMoved(p, saved, dx, dy) {
  for (const item of saved) {
    const node = item.shape ? findEffect(p, item.id)?.effect : editableNode(p, item.id)
    if (!node) continue
    if (item.noise) {
      const { offsetX, offsetY } = item.noise
      Object.assign(node, { offsetX: offsetX + dx, offsetY: offsetY + dy })
    } else if (item.at) {
      node.x = item.at.x + dx
      node.y = item.at.y + dy
    } else if (item.shape) {
      const shape = { ...item.shape, bottom: item.shape.bottom + dy, top: item.shape.top + dy }
      if (shape.kind === 'rect') {
        shape.left = mod(shape.left + dx, WIDTH)
        shape.right = mod(shape.right + dx, WIDTH)
      }
      node.shape = shape
    } else {
      node.rows = item.rows.slice()
      node.background = item.background.slice()
      shiftLayer(node, dx, dy)
    }
  }
}

// Moves a layer's cells by (dx, dy), columns wrapping around; cells moved
// below row 0 are lost (callers keep dy within lowestRow).
export function shiftLayer(layer, dx, dy) {
  const shift = rows => {
    const out = []
    rows.forEach((bits, row) => {
      if (row + dy >= 0) out[row + dy] = rotate(bits, dx, WIDTH)
    })
    for (let row = 0; row < out.length; row++) out[row] ??= 0
    trimRows(out)
    return out
  }
  layer.rows = shift(layer.rows)
  layer.background = shift(layer.background)
}

export function clearLayers(p) {
  for (const node of nodes(p)) {
    if (node.kind === 'layer') {
      node.rows = []
      node.background = []
    }
  }
}

// Moves the selected stitches of the active layer to a new layer above it.
export function splitSelection(p, selection) {
  const source = editableLayer(p)
  if (!source) return
  const mask = selectionMask(selection, p.width)
  const pick = rows => {
    const picked = rows.map((bits, row) => row >= selection.start && row < selection.end ? bits & mask : 0)
    trimRows(picked)
    return picked
  }
  const rows = pick(source.rows)
  const background = pick(source.background)
  if (!rows.length && !background.length) return
  clearSelection(source, selection)
  trimLayer(source)
  addLayer(p, rows, background)
}

// Cells of a layer: 'on' (pattern stitch), 'bg' (background stitch), or null (transparent)

export function getCell(layer, row, col) {
  if (((layer.rows[row] ?? 0) >> col) & 1) return 'on'
  if (((layer.background[row] ?? 0) >> col) & 1) return 'bg'
  return null
}

export function setCell(layer, row, col, state) {
  const bit = 1 << col
  const { on, bg } = cellsAt(layer, row)
  putCells(layer, row, {
    on: state === 'on' ? on | bit : on & ~bit,
    bg: state === 'bg' ? bg | bit : bg & ~bit,
  })
}

// A layer's row, as { on, bg } bits.
export function cellsAt(layer, row) {
  return { on: layer.rows[row] ?? 0, bg: layer.background[row] ?? 0 }
}

export function putCells(layer, row, { on, bg }) {
  for (const rows of [layer.rows, layer.background]) {
    while (rows.length <= row) rows.push(0)
  }
  layer.rows[row] = on
  layer.background[row] = bg
}

export function trimLayer(layer) {
  trimRows(layer.rows)
  trimRows(layer.background)
}

// A layer's defined cells (pattern or background), as rows of bits.
export function definedRows(layer) {
  const length = Math.max(layer.rows.length, layer.background.length)
  return Array.from({ length }, (_, row) => (layer.rows[row] ?? 0) | (layer.background[row] ?? 0))
}

export function trimRows(rows) {
  while (rows.length && rows.at(-1) === 0) rows.pop()
}

export function topRow(rows) {
  for (let row = rows.length - 1; row >= 0; row--) {
    if (rows[row]) return row
  }
  return -1
}

// Selections

// A selection is { start, end, left, cols }: rows [start, end), and `cols`
// columns from `left`, wrapping around (`left` is not normalised).
export function selectionMask(selection, width) {
  return rotate((1 << selection.cols) - 1, selection.left, width)
}

export function selectionContains(selection, { row, col }, width) {
  return row >= selection.start && row < selection.end && mod(col - selection.left, width) < selection.cols
}

// Makes the selected cells of a layer transparent.
export function clearSelection(layer, selection) {
  const mask = selectionMask(selection, WIDTH)
  for (const rows of [layer.rows, layer.background]) {
    for (let row = selection.start; row < Math.min(selection.end, rows.length); row++) rows[row] &= ~mask
  }
}

// Moves the selected cells of a layer by (dx, dy), columns wrapping around. By
// default only the defined cells (pattern and background stitches) move,
// replacing the cells they land on. When opaque, the whole rectangle moves,
// transparent cells included.
//
// Chunks follow the selection: the part of each chunk within the selected rows
// is copied along, and the copies take precedence over the chunks in their way
// (trimmed, or split in two). The original stays where stitches outside the
// selection still use it: it is only removed when it lay entirely within the
// selected rows, and has no pattern stitch left (in any visible layer). Identical neighbouring chunks
// are merged afterwards.
export function moveSelection(p, layer, selection, dx, dy, opaque = false) {
  const { start, end } = selection
  const from = selectionMask(selection, p.width)
  const to = rotate(from, dx, p.width)

  const lifted = []
  for (let row = start; row < end; row++) {
    const { on, bg } = cellsAt(layer, row)
    lifted.push({ on: rotate(on & from, dx, p.width), bg: rotate(bg & from, dx, p.width) })
    putCells(layer, row, { on: on & ~from, bg: bg & ~from })
  }
  const design = composite(p)
  const vacated = p.chunks.filter(chunk => chunk.start >= start && chunk.end <= end && !hasStitches(design, chunk))

  lifted.forEach((cells, index) => {
    const row = start + dy + index
    const replaced = opaque ? to : cells.on | cells.bg
    const { on, bg } = cellsAt(layer, row)
    putCells(layer, row, { on: (on & ~replaced) | cells.on, bg: (bg & ~replaced) | cells.bg })
  })
  trimLayer(layer)

  const copies = p.chunks
    .filter(chunk => chunk.start < end && chunk.end > start)
    .map(chunk => ({ ...chunk, start: Math.max(chunk.start, start) + dy, end: Math.min(chunk.end, end) + dy }))
  p.chunks = p.chunks
    .filter(chunk => !vacated.includes(chunk))
    .flatMap(chunk => subtractSpans(chunk, copies))
    .concat(copies)
  mergeChunks(p)
}

function hasStitches(rows, { start, end }) {
  return rows.slice(start, end).some(bits => bits !== 0)
}

// Sorts the chunks, and joins the touching ones assigning the same yarns.
export function mergeChunks(p) {
  sortChunks(p)
  p.chunks = p.chunks.reduce((merged, chunk) => {
    const previous = merged.at(-1)
    if (previous && previous.end === chunk.start && previous.off === chunk.off && previous.on === chunk.on) {
      previous.end = chunk.end
    } else {
      merged.push(chunk)
    }
    return merged
  }, [])
}

// The parts of a chunk not covered by any of the spans.
function subtractSpans(chunk, spans) {
  let pieces = [chunk]
  for (const span of spans) {
    pieces = pieces.flatMap(piece => {
      if (span.end <= piece.start || span.start >= piece.end) return [piece]
      const kept = []
      if (piece.start < span.start) kept.push({ ...piece, end: span.start })
      if (piece.end > span.end) kept.push({ ...piece, start: span.end })
      return kept
    })
  }
  return pieces
}

// Yarns

export function yarnById(p, id) {
  return p.yarns.find(yarn => yarn.id === id)
}

export function usedYarns(p) {
  return new Set([p.pair, ...p.chunks].flatMap(pair => [pair.off, pair.on]))
}

export function addYarn(p) {
  const labels = new Set(p.yarns.map(yarn => yarn.label))
  let index = 0
  while (labels.has(letter(index)) && index < 26) index++
  p.yarns.push({
    id: Math.max(0, ...p.yarns.map(yarn => yarn.id)) + 1,
    color: PALETTE[p.yarns.length % PALETTE.length],
    label: letter(index),
  })
}

// Puts a yarn in one slot of a pair; if it already sat in the other slot, the two swap.
export function assignYarn(pair, slot, id) {
  const other = slot === 'on' ? 'off' : 'on'
  if (pair[other] === id) pair[other] = pair[slot]
  pair[slot] = id
}

// Chunks

export function chunkAt(p, row) {
  return p.chunks.find(chunk => row >= chunk.start && row < chunk.end)
}

export function pairAt(p, row) {
  return chunkAt(p, row) ?? p.pair
}

export function sortChunks(p) {
  p.chunks.sort((a, b) => a.start - b.start)
}

// The free range around a span: the end of the closest chunk below it, and
// the start of the closest chunk above it (ignoring the span itself).
export function neighbours(p, span) {
  let below = 0
  let above = Infinity
  for (const chunk of p.chunks) {
    if (chunk === span) continue
    if (chunk.end <= span.start) below = Math.max(below, chunk.end)
    else if (chunk.start >= span.end) above = Math.min(above, chunk.start)
  }
  return { below, above }
}

// A fresh chunk contrasts with the default pair: same background, another pattern yarn.
export function newChunkPair(p) {
  const other = p.yarns.find(yarn => yarn.id !== p.pair.off && yarn.id !== p.pair.on)
  return { off: p.pair.off, on: other?.id ?? p.pair.on }
}

// Runs of rows sharing a yarn pair, covering rows [from, to].
export function segments(p, from, to) {
  const list = []
  let row = from
  while (row <= to) {
    const chunk = chunkAt(p, row)
    if (chunk) {
      list.push({ start: chunk.start, end: chunk.end, pair: chunk, chunk })
      row = chunk.end
    } else {
      const { below, above } = neighbours(p, { start: row, end: row + 1 })
      list.push({ start: below, end: above, pair: p.pair, chunk: null })
      row = above
    }
  }
  return list
}
