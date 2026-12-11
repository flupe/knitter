// The active tool and the selection. Not part of the pattern (nor of its history).

import * as store from './state.js'
import { effectSteps } from './layertree.js'
import { moveSelection, clearSelection, trimLayer, editableLayer, editableNode, activeLayer, activeNode, activeEffect, topRow, splitSelection, definedRows, lowestRow, movable, placeMoved } from './model.js'

export const TOOLS = [
  { tool: 'draw', key: 'd' },
  { tool: 'erase', key: 'e' },
  { tool: 'select', key: 's' },
  { tool: 'move', key: 'm' },
]

export const editing = {
  tool: 'draw',      // the tool chosen; see currentTool for the one in use
  selection: null,   // see model.js
  opaque: false,     // moving a selection also moves its background
  // The selected node shown unaffected by the groups holding it (Alt + click
  // in the layer list), rather than with their effects, as by default.
  raw: false,
}

export function setRaw(raw) {
  if (editing.raw === raw) return
  editing.raw = raw
  emit()
}

const listeners = new Set()

export function onToolsChange(fn) {
  listeners.add(fn)
}

function emit() {
  for (const fn of listeners) fn()
}

// The selection is kept between select and move, dropped for the other tools.
const KEEPS_SELECTION = new Set(['select', 'move'])

// Each tool needs something to act on, which the selected node gives or not
// (an effect selected: the node it is on; its own handles work whatever the
// tool):
//   - draw, erase: stitches to paint (a layer)
//   - select: a layer's stitches (a selection is moved, cleared or split within a layer)
//   - move: anything (layers, groups, images, noise, mask shapes)
export function toolAvailable(p, tool) {
  if (tool === 'draw' || tool === 'erase') return Boolean(drawTarget(p))
  if (tool === 'select') return Boolean(activeLayer(p))
  return true
}

// The tool in use: the chosen one, if it can act on the selected node (none
// otherwise, the choice coming back with a node it can act on).
export function currentTool(p = store.pattern()) {
  return toolAvailable(p, editing.tool) ? editing.tool : null
}

export function setTool(tool) {
  if (!toolAvailable(store.pattern(), tool)) return
  if (!(KEEPS_SELECTION.has(tool) && KEEPS_SELECTION.has(editing.tool))) editing.selection = null
  editing.tool = tool
  emit()
}

export const isPaintTool = tool => tool === 'draw' || tool === 'erase'

export function setOpaque(opaque) {
  editing.opaque = opaque
  emit()
}

store.subscribe(p => {
  const layer = activeLayer(p)
  // A selection is within a layer: none with something else selected.
  if (!layer && editing.selection) {
    editing.selection = null
    emit()
  }
})

// What drawing acts on: the selected layer (or the layer of the selected
// effect); nothing for anything else, groups included (which of their layers
// to draw in would be a guess). As shown,
// with effects applied, it is drawn on through the repeats applying to it
// (`via`, the id of the last of them to go through): all of them, or with
// an effect selected, those up to it; the pointer is brought back to the
// copy it lands in. Shown unaffected (`raw`), it is drawn on where clicked.
export function drawTarget(p) {
  const layer = activeLayer(p)
  if (!layer) return null
  if (editing.raw) return { layer, via: null, raw: true }
  const via = activeEffect(p)?.id ?? effectSteps(p, layer.id).at(-1)?.effect.id ?? null
  return { layer, via, raw: false }
}

// The active node, if a repeat: shown in the editor, its vector editable.
export function selectedRepeat(p) {
  const effect = activeEffect(p)
  return effect?.kind === 'repeat' ? effect : null
}

export function select(selection) {
  editing.selection = selection
  emit()
}

export function shifted(selection, dx, dy) {
  return { ...selection, start: selection.start + dy, end: selection.end + dy, left: selection.left + dx }
}

export function nudgeSelection(dx, dy) {
  const selection = editing.selection
  if (!selection || !activeLayer(store.pattern())) return
  const rows = Math.max(dy, -selection.start)
  if (!dx && !rows) return
  store.commit(p => {
    const layer = editableLayer(p)
    moveSelection(p, layer, selection, dx, rows, editing.opaque)
    trimLayer(layer)
  })
  select(shifted(selection, dx, rows))
}

// Moves the selected node (its layers' stitches and its masks' shapes) by (dx, dy).
export function nudgeNode(dx, dy) {
  const p = store.pattern()
  const node = activeNode(p)
  const lowest = lowestRow(node)
  if (lowest < 0) return
  const rows = Math.max(dy, -lowest)
  if (!dx && !rows) return
  const saved = movable(node)
  store.commit(p => placeMoved(p, saved, dx, rows))
}

export function deleteSelection() {
  const selection = editing.selection
  if (!selection || !activeLayer(store.pattern())) return
  store.commit(p => {
    const layer = editableLayer(p)
    clearSelection(layer, selection)
    trimLayer(layer)
  })
}

// Selects all the rows of the active layer.
export function selectLayer() {
  const p = store.pattern()
  const layer = activeLayer(p)
  if (!layer) return
  const top = topRow(definedRows(layer))
  if (!KEEPS_SELECTION.has(editing.tool)) setTool('select')
  select(top < 0 ? null : { start: 0, end: top + 1, left: 0, cols: p.width })
}

// Moves the selected stitches to a new layer.
export function splitToLayer() {
  const selection = editing.selection
  if (!selection || !activeLayer(store.pattern())) return
  store.commit(p => splitSelection(p, selection))
}
