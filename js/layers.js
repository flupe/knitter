// The layer tree, top first: under each row, its effects (in the order they
// apply), then, for a group, its contents. Click a row to select it, drag it
// to move it (into a group, or out of it; an effect within its chain or to
// another), double-click its name to rename it. A selected effect shows its
// options (and a repeat's vector or a mask's shape in the editor).

import * as store from './state.js'
import {
  addLayer, duplicateLayer, removeLayer, canRemove, moveNode, mergeDown, canMergeDown,
  activeNode, activeEffect, addEffect, moveEffect, wrapInGroup, addNoiseLayer, ungroup, canUngroup, flatten, canFlatten, flattensToImage, replaceWithImage, definedRows, createMask, toMask, MAX_ROW, MAX_SCALE,
} from './model.js'
import { walk, contains, isGroup, findEffect, finiteRows, WIDTH } from './layertree.js'
import { derived } from './derived.js'
import { editing, onToolsChange, splitToLayer, select, setRaw } from './tools.js'
import { el } from './dom.js'
import { METHODS } from './dither.js'
import { addImageFiles, rasterize } from './imageview.js'
import { imageFor } from './images.js'
import { ROW_RATIO, view, rowPosition } from './view.js'

const DRAG_THRESHOLD = 4
const INDENT = 28        // px per nesting level (keep in sync with --indent in style.css)
const EYE_COLUMN = 30    // px, the visibility column left of the tree (--eye-column)

// The groups folded in the list (their rows hidden), by id: not part of the
// pattern (nor of its history), but remembered.
const FOLDED_KEY = 'knitter:folded'
const folded = new Set(readFolded())

function readFolded() {
  try {
    const ids = JSON.parse(localStorage.getItem(FOLDED_KEY))
    return Array.isArray(ids) ? ids.filter(Number.isInteger) : []
  } catch {
    return []
  }
}

function toggleFolded(id) {
  if (!folded.delete(id)) folded.add(id)
  localStorage.setItem(FOLDED_KEY, JSON.stringify([...folded]))
}

export function initLayers(root) {
  const list = el('div', { class: 'layer-list' })
  const line = el('div', { class: 'drop-line', hidden: true })
  const action = (label, title, run) => el('button', { type: 'button', title, onclick: run }, label)
  const height = () => derived().card.designHeight
  const buttons = {
    duplicate: action('dup', 'Duplicate', () => store.commit(duplicateLayer)),
    split: action('split', 'Move the selected stitches to a new layer', splitToLayer),
    merge: action('merge ↓', 'Merge into the layer below', () => {
      const rows = height()
      store.commit(p => mergeDown(p, rows))
    }),
    flatten: action('flatten', 'Apply its effects: a plain layer of what it shows (an image or noise not dithered: a picture, at one pixel per stitch)', async () => {
      const p = store.pattern()
      const rows = height()
      if (!flattensToImage(p)) {
        store.commit(q => flatten(q, rows))
        return
      }
      const id = activeNode(p).id
      const picture = await rasterize(activeNode(p), rows)
      if (picture) store.commit(q => replaceWithImage(q, id, picture.key, picture.rows))
    }),
    ungroup: action('ungroup', 'Remove the group, keeping what it holds (not with effects of its own)', () => store.commit(ungroup)),
    remove: action('delete', 'Delete', () => store.commit(removeLayer)),
  }
  buttons.remove.classList.add('danger')
  // Adding: new layers, or groups around the selected one.
  const ADDS = {
    layer: ['layer', 'A layer of stitches', () => store.commit(p => addLayer(p))],
    image: ['image', 'A picture to draw over (or drop one on the grid)', () => imageInput.click()],
    noise: ['noise', 'Grey values (dither it to make stitches); masked to the selection, if any', () => {
      const selection = editing.selection
      store.commit(p => addNoiseLayer(p, selection))
      select(null)
    }],
    group: ['group', 'Puts the selected row in a group, to keep layers together (drag rows into it)', () => store.commit(wrapInGroup)],
    repeat: ['repeat', 'Stamps copies of the selected row along a vector', () => store.commit(p => addEffect(p, 'repeat'))],
    mask: ['mask', 'Clips the selected row', () => store.commit(p => addEffect(p, 'mask'))],
    dither: ['dither', 'Turns the grey values (images, noise) of the selected row into stitches', () => store.commit(p => addEffect(p, 'dither'))],
  }
  // Two menus: new layers, and effects for the selected row. Native selects;
  // their options carry an icon where the browser draws options' contents.
  const option = key => el('option', { value: key, title: ADDS[key][1] },
    el('span', { class: `node-icon kind-${key}`, 'aria-hidden': 'true' }), ADDS[key][0])
  const menu = (kind, label, title, keys) => {
    const select = el('select', { class: `add-menu add-${kind}`, title, 'aria-label': title },
      el('option', { value: '', disabled: true, hidden: true }, label),
      keys.map(option),
    )
    select.value = ''
    select.addEventListener('change', () => {
      const run = ADDS[select.value]?.[2]
      select.value = ''
      select.blur()
      run?.()
    })
    return select
  }
  const add = [
    menu('layer', '', 'Add a layer, image, noise or group', ['layer', 'image', 'noise', 'group']),
    menu('effect', 'fx', 'Add an effect to the selected row (after the selected effect, if any)', ['repeat', 'mask', 'dither']),
  ]
  const imageInput = el('input', {
    type: 'file',
    accept: 'image/*',
    multiple: true,
    hidden: true,
    onchange: () => {
      const files = [...imageInput.files]
      imageInput.value = ''
      // Centred on the middle of the editor's view.
      addImageFiles(files, Math.max(0, rowPosition(view.height / 2)))
    },
  })
  const images = imageOptions()
  const dithers = ditherOptions()
  const noises = noiseOptions()
  const options = repeatOptions()
  const masks = maskOptions()
  root.append(list, el('div', { class: 'layer-actions' }, add, Object.values(buttons)), options.node, masks.node, dithers.node, noises.node, images.node, imageInput)

  let drag = null       // { id, y, moved }
  let renaming = false
  // The rows shown, by node or effect id: { signature, element }. A row is
  // only rebuilt when what it shows changes (see signature); being selected
  // is not part of it (see highlight), so that clicking a row never replaces
  // it under the pointer.
  const shown = new Map()

  store.subscribe(render)
  onToolsChange(render)
  // A press released off its row before it became a drag (rows only get the
  // release once dragging, when they capture the pointer).
  addEventListener('pointerup', () => {
    if (drag && !drag.moved) {
      drag = null
      highlight(store.pattern())
    }
  })
  render()

  function render() {
    const p = store.pattern()
    if (!drag && !renaming) update(p)
    highlight(p)
    const active = activeNode(p)
    buttons.split.disabled = !editing.selection || active.kind !== 'layer'
    buttons.merge.disabled = !canMergeDown(p)
    buttons.ungroup.disabled = !canUngroup(p)
    buttons.flatten.disabled = !canFlatten(p)
    buttons.remove.disabled = !canRemove(p)
    options.render()
    masks.render()
    images.render()
    dithers.render()
    noises.render()
  }

  // A node's icon; a group's, or a node's with effects, folds or unfolds it when clicked.
  function icon(node) {
    if (!isGroup(node) && !node.effects.length) return el('span', { class: `node-icon kind-${node.kind}`, role: 'img', 'aria-label': node.kind, title: node.kind })
    const shut = folded.has(node.id)
    return el('button', {
      type: 'button',
      class: `node-icon kind-${node.kind}${shut ? ' folded' : ''}`,
      'aria-label': `${node.kind}: ${shut ? 'unfold' : 'fold'}`,
      'aria-expanded': String(!shut),
      title: `${node.kind}: click to ${shut ? 'unfold' : 'fold'}`,
      onclick: () => {
        toggleFolded(node.id)
        render()
      },
    })
  }

  // A row, after the tree lines leading to it: one column per level, each
  // going on down past the row (when more siblings follow, in that level) or not.
  function row(entry) {
    if (entry.effect) return effectRow(entry)
    const { node, depth, trail, last } = entry
    const id = node.id
    const guides = treeGuides(depth, trail, last ? 'elbow' : 'tee')
    // A checkbox, drawn as an eye.
    const visible = el('input', {
      type: 'checkbox',
      class: 'eye',
      checked: node.visible,
      'aria-label': `${node.name} visible`,
      title: 'Visible (hidden layers are left out of the card)',
      onchange: () => store.commit(p => {
        find(p, id).visible = visible.checked
      }),
    })
    const name = el('span', { class: 'layer-name', title: 'Double-click to rename', ondblclick: () => rename(name, id) }, node.name)
    const info = detailOf(node)
    const detail = info && el('span', { class: 'layer-count', title: info.title }, info.text)
    const layer = el('div', {
      class: `layer ${node.kind}${id === store.pattern().active && editing.raw ? ' raw' : ''}`,
      'data-id': id,
      'aria-current': String(id === store.pattern().active),
      title: 'Alt + click: show it unaffected by effects',
      onpointerdown: event => onDown(event, id),
      onpointermove: onMove,
      onpointerup: onUp,
      onpointercancel: () => {
        drag = null
        line.hidden = true
        render()
      },
    }, icon(node), name, detail)
    // The eyes in a column of their own, aligned whatever the depth.
    return el('div', { class: 'layer-entry' }, el('span', { class: 'eye-cell' }, visible), guides, layer)
  }

  // The tree lines before a row: one column per level, each going on down
  // past the row (when more siblings follow, in that level) or not; the last
  // one, `kind`, leading to the row.
  function treeGuides(depth, trail, kind) {
    return Array.from({ length: depth }, (_, level) => {
      const guide = level === depth - 1 ? kind : trail[level] ? 'blank' : 'pipe'
      return el('span', { class: `tree-guide ${guide}` })
    })
  }

  // An effect's row, under its node's, in the order they apply: a step on a
  // line of its own (square), its dot a checkbox switching it on (filled) or
  // off (hollow).
  function effectRow({ effect, depth, trail, lastStep }) {
    const id = effect.id
    const toggle = el('input', {
      type: 'checkbox',
      class: 'step-toggle',
      checked: effect.enabled,
      'aria-label': `${effect.kind} on`,
      title: `${EFFECT_TITLES[effect.kind]} on (off: skipped)`,
      onchange: () => store.commit(p => {
        findEffect(p, id).effect.enabled = toggle.checked
      }),
    })
    const layer = el('div', {
      class: `layer effect ${effect.kind}`,
      'data-id': id,
      'aria-current': String(id === store.pattern().active),
      title: 'Drag to reorder (effects apply from top to bottom), or onto another row',
      onpointerdown: event => onDown(event, id),
      onpointermove: onMove,
      onpointerup: onUp,
      onpointercancel: () => {
        drag = null
        line.hidden = true
        render()
      },
    },
    el('span', { class: `node-icon kind-${effect.kind}`, role: 'img', 'aria-label': effect.kind }),
    el('span', { class: 'layer-name' }, effect.kind),
    el('span', { class: `layer-count${effect.enabled ? '' : ' off'}` }, SUMMARIES[effect.kind](effect)))
    const guides = treeGuides(depth, trail, lastStep ? 'step-last' : 'step')
    guides.at(-1).append(toggle)
    return el('div', { class: 'layer-entry' }, el('span', { class: 'eye-cell' }), guides, layer)
  }

  // Brings the list up to date: walks the tree (cheap: a few small objects),
  // rebuilds the rows whose signature changed, drops the ones gone, and moves
  // the elements only if their order changed.
  function update(p) {
    const rows = [...walkTopFirst(p.layers, folded)].map(entry => {
      const id = (entry.effect ?? entry.node).id
      const key = signature(entry)
      let cached = shown.get(id)
      if (cached?.signature !== key) {
        cached = { signature: key, element: row(entry) }
        shown.set(id, cached)
      }
      return { id, element: cached.element }
    })
    const present = new Set(rows.map(item => item.id))
    for (const id of shown.keys()) {
      if (!present.has(id)) shown.delete(id)
    }
    const elements = rows.map(item => item.element)
    const current = list.children
    const same = current.length === elements.length + 1 && elements.every((element, index) => current[index] === element)
    if (!same) list.replaceChildren(...elements, line)
  }

  // What a row shows, as a string: the row is rebuilt when it changes.
  function signature(entry) {
    const common = [entry.depth, entry.trail.join(), entry.last ?? null, entry.lastStep ?? null]
    if (entry.effect) {
      const { kind, enabled } = entry.effect
      return JSON.stringify([...common, 'effect', kind, enabled, SUMMARIES[kind](entry.effect)])
    }
    const { node } = entry
    return JSON.stringify([...common, node.kind, node.name, node.visible, folded.has(node.id), isGroup(node) || node.effects.length > 0, detailOf(node)?.text])
  }

  // Marks the active node, without rebuilding the list.
  // Also clears the marks of a drag once over.
  function highlight(p) {
    for (const node of list.querySelectorAll('.layer')) {
      const current = Number(node.dataset.id) === p.active
      node.setAttribute('aria-current', String(current))
      node.classList.toggle('raw', current && editing.raw)
      if (!drag) node.classList.remove('dragging')
    }
  }

  function activate(id) {
    if (store.pattern().active === id) return
    store.change(p => {
      p.active = id
    })
  }

  // Single click selects, a drag moves.
  function onDown(event, id) {
    if (event.button !== 0 || event.target.closest('input')) return
    // Set first: the list is not rebuilt while dragging. The pointer is only
    // captured once it moves: captured, clicks would go to the row, not the
    // name, and double-clicking it would not rename.
    drag = { id, y: event.clientY, moved: false }
    // Alt: shown unaffected by the groups holding it.
    setRaw(event.altKey)
    activate(id)
  }

  function onMove(event) {
    if (!drag) return
    if (!drag.moved && Math.abs(event.clientY - drag.y) < DRAG_THRESHOLD) return
    if (!drag.moved) {
      drag.moved = true
      event.currentTarget.setPointerCapture(event.pointerId)
      const p = store.pattern()
      drag.effect = Boolean(findEffect(p, drag.id))
      const dragged = find(p, drag.id)
      const moving = dragged ? [...walk([dragged])].flatMap(({ node }) => [node.id, ...node.effects.map(effect => effect.id)]) : [drag.id]
      for (const node of list.querySelectorAll('.layer')) {
        node.classList.toggle('dragging', moving.includes(Number(node.dataset.id)))
      }
    }
    const target = drag.effect ? effectDropTarget(event) : dropTarget(event)
    line.hidden = !target
    if (!target) return
    line.style.top = `${target.y}px`
    line.style.left = `${EYE_COLUMN + target.depth * INDENT}px`
  }

  function onUp(event) {
    if (!drag) return
    // Computed before clearing the drag: the target leaves the dragged node out.
    const target = drag.moved ? (drag.effect ? effectDropTarget(event) : dropTarget(event)) : null
    const { id, moved, effect } = drag
    drag = null
    line.hidden = true
    if (target && effect) store.commit(p => moveEffect(p, id, target.owner, target.index))
    else if (target) store.commit(p => moveNode(p, id, target.parent, target.index))
    else render()
  }

  // Where a drop at the pointer would put the dragged node: a list (its
  // parent's id, null at the top) and an index in it (0: bottom), counted once
  // the dragged node is out of the way; and where to draw the line (y, depth).
  // The upper half of a row puts it above that row, the lower half below it,
  // or, on a repeat, inside it (on top). Below the bottom row of a repeat, the
  // pointer's x chooses how many levels to come out of it.
  function dropTarget(event) {
    const p = store.pattern()
    const dragged = find(p, drag.id)
    const entries = [...walkTopFirst(p.layers, folded)].filter(entry => !entry.effect && !contains(dragged, entry.node.id))
    if (!entries.length) return null
    const listBox = list.getBoundingClientRect()
    const rows = new Map([...list.querySelectorAll('.layer')].map(node => [Number(node.dataset.id), node]))
    const boxOf = entry => rows.get(entry.node.id).getBoundingClientRect()

    let at = entries.findIndex(entry => event.clientY < boxOf(entry).bottom)
    if (at < 0) at = entries.length - 1
    const entry = entries[at]
    const box = boxOf(entry)
    const lower = event.clientY >= box.top + box.height / 2

    let place
    if (!lower) {
      place = { entry, where: 'above', y: box.top }
    } else if (isGroup(entry.node)) {
      // Under its effects, if shown.
      const steps = folded.has(entry.node.id) ? [] : entry.node.effects
      const under = steps.length ? rows.get(steps.at(-1).id).getBoundingClientRect().bottom : box.bottom
      place = { entry, where: 'inside', y: under }
    } else {
      // Coming out of repeats, while the row is the bottom one of its repeat.
      const depth = Math.max(0, Math.floor((event.clientX - listBox.left - EYE_COLUMN - 8) / INDENT))
      let target = entry
      while (target.depth > depth && target.index === bottomIndex(target, dragged) && target.parent) {
        target = findEntry(p, target.parent.id)
      }
      place = { entry: target, where: 'below', y: box.bottom }
    }

    const { node, parent, list: siblings, index, depth } = place.entry
    let result
    if (place.where === 'inside') {
      const shift = node.children.includes(dragged) ? 1 : 0
      result = { parent: node.id, index: node.children.length - shift, depth: depth + 1 }
    } else {
      // The list holding the target, without the dragged node.
      const position = place.where === 'above' ? index + 1 : index
      const shift = siblings.includes(dragged) && siblings.indexOf(dragged) < position ? 1 : 0
      result = { parent: parent?.id ?? null, index: position - shift, depth }
    }
    return { ...result, y: place.y - listBox.top }
  }

  // Where a drop at the pointer would put the dragged effect: a node's chain
  // (`owner`, its id) and an index in it (0: applied first), counted once the
  // effect is out of the way; and where to draw the line (y, depth). On an
  // effect's row, above or below it; on a node's row, first in its chain.
  function effectDropTarget(event) {
    const p = store.pattern()
    const entries = [...walkTopFirst(p.layers, folded)].filter(entry => entry.effect?.id !== drag.id)
    const from = findEffect(p, drag.id)
    if (!entries.length || !from) return null
    const listBox = list.getBoundingClientRect()
    const rows = new Map([...list.querySelectorAll('.layer')].map(node => [Number(node.dataset.id), node]))
    const boxOf = entry => rows.get((entry.effect ?? entry.node).id).getBoundingClientRect()
    let at = entries.findIndex(entry => event.clientY < boxOf(entry).bottom)
    if (at < 0) at = entries.length - 1
    const entry = entries[at]
    const box = boxOf(entry)
    let owner, index, y
    if (entry.effect) {
      const lower = event.clientY >= box.top + box.height / 2
      owner = entry.owner
      index = owner.effects.indexOf(entry.effect) + (lower ? 1 : 0)
      y = lower ? box.bottom : box.top
    } else {
      owner = entry.node
      index = 0
      y = box.bottom
    }
    if (from.owner === owner && from.index < index) index--
    const depth = entry.effect ? entry.depth : entry.depth + 1
    return { owner: owner.id, index, y: y - listBox.top, depth }
  }

  function rename(span, id) {
    renaming = true
    const original = span.textContent
    const input = el('input', { class: 'layer-name', value: original, spellcheck: false })
    let done = false
    const finish = keep => {
      if (done) return
      done = true
      renaming = false
      const value = input.value.trim()
      if (keep && value && value !== original) {
        store.commit(p => {
          find(p, id).name = value
        })
      } else {
        // Unchanged, the row is not rebuilt: the name goes back in place.
        input.replaceWith(span)
        render()
      }
    }
    input.addEventListener('keydown', event => {
      event.stopPropagation()
      if (event.key === 'Enter') finish(true)
      else if (event.key === 'Escape') finish(false)
    })
    input.addEventListener('blur', () => finish(true))
    input.addEventListener('pointerdown', event => event.stopPropagation())
    span.replaceWith(input)
    input.focus()
    input.select()
  }
}

// Options of the active repeat. Its vector can also be dragged in the editor.
function repeatOptions() {
  const fields = [
    ['dy', 'vector rows', -999, 999],
    ['dx', 'vector cols', -23, 23],
    ['count', 'copies', 1, 999],
  ].map(([key, label, min, max]) => {
    const input = el('input', { type: 'number', name: key, min, max })
    return { key, input, node: el('label', { class: 'number' }, label, input) }
  })
  const checks = [
    ['enabled', 'on', 'Off: the contents are shown once, as they are'],
    ['infinite', 'infinite', 'Repeat over the whole card'],
    ['both', 'both ways', 'Also repeat downwards'],
  ].map(([key, label, title]) => {
    const input = el('input', { type: 'checkbox', name: key })
    return { key, input, node: el('label', { title }, input, label) }
  })

  const node = el('form', { class: 'node-options', autocomplete: 'off' },
    el('fieldset', {},
      el('legend', {}, 'repeat'),
      fields.map(field => field.node),
      checks.map(check => check.node),
    ),
  )
  node.addEventListener('submit', event => event.preventDefault())
  node.addEventListener('input', event => {
    const input = event.target
    const value = input.type === 'checkbox' ? input.checked : Math.round(input.valueAsNumber)
    if (Number.isNaN(value)) return
    store.commit(p => {
      const repeat = activeEffect(p)
      if (repeat?.kind !== 'repeat') return
      repeat[input.name] = typeof value === 'number'
        ? Math.max(Number(input.min), Math.min(Number(input.max), value))
        : value
    })
  })

  function render() {
    const repeat = activeEffect(store.pattern())
    node.hidden = repeat?.kind !== 'repeat'
    if (node.hidden) return
    for (const { key, input } of fields) {
      if (input !== document.activeElement) input.value = repeat[key]
    }
    for (const { key, input } of checks) input.checked = repeat[key]
    fields.find(field => field.key === 'count').input.disabled = repeat.infinite
  }

  return { node, render }
}

// Options of the active mask. Rows and columns are shown 1-based. Its edges
// can also be dragged in the editor.
function maskOptions() {
  const kind = el('select', { name: 'kind' },
    el('option', { value: 'rows' }, 'rows'),
    el('option', { value: 'rect' }, 'rectangle'),
  )
  const number = (key, label, max) => {
    const input = el('input', { type: 'number', name: key, min: 1, max })
    return { key, input, node: el('label', { class: 'number' }, label, input) }
  }
  const fields = [
    number('bottom', 'from row', MAX_ROW + 1),
    number('top', 'to row', MAX_ROW + 1),
    number('left', 'from col', WIDTH),
    number('right', 'to col', WIDTH),
  ]
  const enabled = el('input', { type: 'checkbox', name: 'enabled' })
  const invert = el('input', { type: 'checkbox', name: 'invert' })
  const node = el('form', { class: 'node-options', autocomplete: 'off' },
    el('fieldset', {},
      el('legend', {}, 'mask'),
      el('label', { class: 'number wide', title: 'The shape the contents are clipped to' }, 'clip to', kind),
      fields.map(field => field.node),
      el('label', { title: 'Off: the contents are shown whole' }, enabled, 'on'),
      el('label', { title: 'Keep what lies outside instead' }, invert, 'invert'),
    ),
  )
  node.addEventListener('submit', event => event.preventDefault())
  node.addEventListener('input', event => {
    const input = event.target
    store.commit(p => {
      const found = findEffect(p, p.active)
      const mask = found?.effect
      if (mask?.kind !== 'mask') return
      if (input === kind) mask.shape = createMask(kind.value, finiteRows(found.owner, found.index), 0, 23, mask.shape)
      else if (input === enabled) mask.enabled = enabled.checked
      else if (input === invert) mask.shape.invert = invert.checked
      else {
        const value = Math.round(input.valueAsNumber)
        if (Number.isNaN(value)) return
        const shape = { ...mask.shape, [input.name]: value - 1 }
        // Moving an end past the other one moves both.
        if (input.name === 'bottom') shape.top = Math.max(shape.top, shape.bottom)
        if (input.name === 'top') shape.bottom = Math.min(shape.bottom, shape.top)
        mask.shape = toMask(shape)
      }
    })
  })

  function render() {
    const mask = activeEffect(store.pattern())
    node.hidden = mask?.kind !== 'mask'
    if (node.hidden) return
    const { shape } = mask
    kind.value = shape.kind
    for (const { key, input, node: label } of fields) {
      label.hidden = shape.kind === 'rows' && (key === 'left' || key === 'right')
      if (!label.hidden && input !== document.activeElement) input.value = shape[key] + 1
    }
    enabled.checked = mask.enabled
    invert.checked = shape.invert
  }

  return { node, render }
}

const METHOD_NAMES = { 'floyd-steinberg': 'Floyd–Steinberg', bayer: 'ordered (Bayer)', threshold: 'threshold' }

// A slider with its value shown after it; `show(value)` sets both.
function slider(key, label, { min, max, step, format = String, title }) {
  const input = el('input', { type: 'range', name: key, min, max, step })
  const output = el('output', {})
  const show = value => {
    input.value = value
    output.textContent = format(Number(input.value))
    // The filled part of the track, where browsers do not draw it themselves.
    input.style.setProperty('--progress', `${((input.value - min) / (max - min)) * 100}%`)
  }
  return { key, input, show, node: el('label', { class: 'slider', title }, label, input, output) }
}

// Options of the active noise. It covers the whole canvas: masks clip it.
function noiseOptions() {
  const sliders = [
    slider('scale', 'scale', { min: 1, max: MAX_SCALE, step: 0.5, title: 'Size of the features, in stitches (seamless: rounded so that a whole number fit across, so at most the width)' }),
    slider('stretch', 'stretch', { min: 0.2, max: 5, step: 0.1, format: value => value.toFixed(1), title: 'Taller features above 1, flatter below' }),
    slider('contrast', 'contrast', { min: 0.1, max: 5, step: 0.1, format: value => value.toFixed(1), title: 'Spreads the grey values away from the middle' }),
  ]
  const number = (key, label, min, max, title) => {
    const input = el('input', { type: 'number', name: key, min, max, step: 1 })
    return { key, input, node: el('label', { class: 'number', title }, label, input) }
  }
  const fields = [
    number('octaves', 'detail', 1, 6, 'Octaves: finer and finer detail added'),
    number('seed', 'seed', 0, 999999),
  ]
  const reroll = el('button', { type: 'button', title: 'Another noise' }, 'new seed')
  const seamless = el('input', { type: 'checkbox', name: 'seamless' })
  const node = el('form', { class: 'node-options', autocomplete: 'off' },
    el('fieldset', {},
      el('legend', {}, 'noise'),
      sliders.map(field => field.node),
      fields.map(field => field.node),
      el('label', { title: 'Goes round the columns without a seam (the scale is then rounded so that a whole number of features fit across)' }, seamless, 'seamless'),
      el('div', { class: 'actions' }, reroll),
    ),
  )
  node.addEventListener('submit', event => event.preventDefault())
  node.addEventListener('input', event => {
    const input = event.target
    if (input === seamless) {
      store.commit(p => {
        const noise = activeNode(p)
        if (noise.kind === 'noise') noise.seamless = seamless.checked
      })
      return
    }
    const value = input.valueAsNumber
    if (Number.isNaN(value)) return
    store.commit(p => {
      const noise = activeNode(p)
      if (noise.kind !== 'noise') return
      const clamped = Math.max(Number(input.min), Math.min(Number(input.max), value))
      noise[input.name] = input.type === 'number' ? Math.round(clamped) : clamped
    })
  })
  reroll.addEventListener('click', () => store.commit(p => {
    const noise = activeNode(p)
    if (noise.kind === 'noise') noise.seed = Math.floor(Math.random() * 999999)
  }))

  function render() {
    const noise = activeNode(store.pattern())
    node.hidden = noise.kind !== 'noise' || Boolean(activeEffect(store.pattern()))
    if (node.hidden) return
    for (const { key, show } of sliders) show(noise[key])
    seamless.checked = noise.seamless
    for (const { key, input } of fields) {
      if (input !== document.activeElement) input.value = noise[key]
    }
  }

  return { node, render }
}

// Options of the active dither effect.
function ditherOptions() {
  const method = el('select', { name: 'method' }, METHODS.map(value => el('option', { value }, METHOD_NAMES[value])))
  const level = slider('level', 'level', { min: 0, max: 100, step: 1, format: value => `${value}%`, title: 'Higher: more pattern stitches' })
  const enabled = el('input', { type: 'checkbox', name: 'enabled' })
  const invert = el('input', { type: 'checkbox', name: 'invert' })
  const node = el('form', { class: 'node-options', autocomplete: 'off' },
    el('fieldset', {},
      el('legend', {}, 'dither'),
      el('label', { class: 'number wide' }, 'method', method),
      level.node,
      el('label', { title: 'Off: the contents show as they are (images make no stitches)' }, enabled, 'on'),
      el('label', { title: 'Dark makes background stitches, light pattern ones' }, invert, 'invert'),
    ),
  )
  node.addEventListener('submit', event => event.preventDefault())
  node.addEventListener('input', event => {
    const input = event.target
    store.commit(p => {
      const dither = activeEffect(p)
      if (dither?.kind !== 'dither') return
      if (input === method) dither.method = method.value
      else if (input === enabled) dither.enabled = enabled.checked
      else if (input === invert) dither.invert = invert.checked
      else if (input === level.input) dither.level = level.input.valueAsNumber / 100
    })
  })

  function render() {
    const dither = activeEffect(store.pattern())
    node.hidden = dither?.kind !== 'dither'
    if (node.hidden) return
    method.value = dither.method
    level.show(Math.round(dither.level * 100))
    enabled.checked = dither.enabled
    invert.checked = dither.invert
  }

  return { node, render }
}

// Options of the active image layer. It can also be moved, resized and
// rotated in the editor.
function imageOptions() {
  const number = (key, label, min, max, step) => {
    const input = el('input', { type: 'number', name: key, min, max, step })
    return { key, input, node: el('label', { class: 'number' }, label, input) }
  }
  const fields = [
    number('width', 'width', 0.5, 9999, 'any'),
    number('height', 'height', 0.5, 9999, 'any'),
    number('rotation', 'rotation °', -180, 180, 1),
  ]
  const opacity = slider('opacity', 'opacity', { min: 0, max: 100, step: 1, format: value => `${value}%`, title: 'As shown over the grid (dithering ignores it)' })
  const checks = [['flipX', 'flip ↔'], ['flipY', 'flip ↕']].map(([key, label]) => {
    const input = el('input', { type: 'checkbox', name: key })
    return { key, input, node: el('label', {}, input, label) }
  })
  const fit = el('button', { type: 'button', title: 'Across the whole width, in its own proportions, unrotated' }, 'fit width')
  const node = el('form', { class: 'node-options', autocomplete: 'off' },
    el('fieldset', {},
      el('legend', {}, 'image'),
      fields.map(field => field.node),
      opacity.node,
      checks.map(check => check.node),
      el('div', { class: 'actions wide' }, fit),
    ),
  )
  node.addEventListener('submit', event => event.preventDefault())
  node.addEventListener('input', event => {
    const input = event.target
    store.commit(p => {
      const image = activeNode(p)
      if (image.kind !== 'image') return
      if (input.type === 'checkbox') {
        image[input.name] = input.checked
        return
      }
      const value = input.valueAsNumber
      if (Number.isNaN(value)) return
      const clamped = Math.max(Number(input.min), Math.min(Number(input.max), value))
      image[input.name] = input.name === 'opacity' ? clamped / 100 : clamped
    })
  })
  fit.addEventListener('click', () => store.commit(p => {
    const image = activeNode(p)
    const picture = image.kind === 'image' && imageFor(image.image)
    if (!picture) return
    image.width = WIDTH
    image.height = WIDTH * (picture.naturalHeight / picture.naturalWidth) / ROW_RATIO
    image.x = WIDTH / 2
    image.rotation = 0
  }))

  function render() {
    const image = activeNode(store.pattern())
    node.hidden = image.kind !== 'image' || Boolean(activeEffect(store.pattern()))
    if (node.hidden) return
    for (const { key, input } of fields) {
      if (input !== document.activeElement) input.value = round(image[key])
    }
    opacity.show(Math.round(image.opacity * 100))
    for (const { key, input } of checks) input.checked = image[key]
  }

  return { node, render }
}

const round = value => Math.round(value * 10) / 10

// The tree as displayed: top first, each repeat followed by its contents.
// `last`: the node is the last of its list as displayed (its bottom one);
// `trail[level]`: the same for its ancestor at that depth (from 0).
// Nodes top first, as listed, each followed by its effects (entries
// { effect, owner, depth, trail, lastStep }) then its children; a folded
// node's (ids in `folded`) left out.
function* walkTopFirst(nodes, folded = new Set(), parent = null, depth = 0, trail = []) {
  for (let index = nodes.length - 1; index >= 0; index--) {
    const node = nodes[index]
    const last = index === 0
    yield { node, list: nodes, index, parent, depth, trail, last }
    if (folded.has(node.id)) continue
    const inner = depth > 0 ? [...trail, last] : trail
    const children = isGroup(node) ? node.children : []
    for (const [step, effect] of node.effects.entries()) {
      yield { effect, owner: node, depth: depth + 1, trail: inner, lastStep: step === node.effects.length - 1 && !children.length }
    }
    if (children.length) yield* walkTopFirst(children, folded, node, depth + 1, inner)
  }
}

// The index of the bottom node of an entry's list, the dragged node aside.
function bottomIndex(entry, dragged) {
  return entry.list[0] === dragged ? 1 : 0
}

const findEntry = (p, id) => [...walk(p.layers)].find(entry => entry.node.id === id)
const find = (p, id) => findEntry(p, id)?.node

// The figure on the right of a node's row: { text, title }, or null.
function detailOf(node) {
  if (node.kind === 'noise') return { text: `${round(node.scale)} · ${node.octaves}×`, title: 'scale, detail' }
  if (node.kind === 'image') return { text: `${round(node.width)} × ${round(node.height)}`, title: 'columns × rows' }
  if (node.kind === 'layer') return { text: String(definedRows(node).reduce((sum, bits) => sum + popcount(bits), 0)), title: 'stitches (pattern and background)' }
  if (node.kind === 'group') return { text: String(node.children.length), title: 'rows in it' }
  return null
}

const EFFECT_TITLES = { mask: 'Clipping', repeat: 'Repeating', dither: 'Dithering' }

const SUMMARIES = {
  mask: node => maskSummary(node),
  repeat: node => summary(node),
  dither: ({ method, level, invert }) => `${{ 'floyd-steinberg': 'F–S', bayer: 'Bayer', threshold: 'threshold' }[method]} ${Math.round(level * 100)}%${invert ? ' inv.' : ''}`,
}

// Rows and columns shown 1-based.
function maskSummary({ shape }) {
  const rows = `${shape.bottom + 1}–${shape.top + 1}`
  const area = shape.kind === 'rect' ? `${rows} × ${shape.left + 1}–${shape.right + 1}` : `rows ${rows}`
  return shape.invert ? `not ${area}` : area
}

function summary({ dx, dy, count, infinite, both }) {
  const vector = [dy > 0 && `↑${dy}`, dy < 0 && `↓${-dy}`, dx > 0 && `→${dx}`, dx < 0 && `←${-dx}`].filter(Boolean).join(' ') || '·'
  return `${vector} ${infinite ? '∞' : `×${count}`}${both ? ' ±' : ''}`
}

function popcount(bits) {
  let count = 0
  for (; bits; bits &= bits - 1) count++
  return count
}
