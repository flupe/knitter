// Popover to choose the yarn pair of a chunk, or the default pair.

import * as store from './state.js'
import { assignYarn } from './model.js'
import { showAt } from './popover.js'
import { el, textColorFor } from './dom.js'

const SLOTS = [['off', 'background'], ['on', 'pattern']]

export function initPicker(popover) {
  let target = null   // a chunk, or null for the default pair

  store.subscribe(() => {
    if (popover.matches(':popover-open')) render()
  })

  // Chunks are replaced on undo/redo: the popover closes if its chunk is gone.
  function pairOf(p) {
    if (!target) return p.pair
    return p.chunks.includes(target) ? target : null
  }

  function render() {
    const p = store.pattern()
    const pair = pairOf(p)
    if (!pair) {
      popover.hidePopover()
      return
    }
    popover.replaceChildren(
      el('h3', {}, target ? `rows ${target.start + 1}–${target.end}` : 'default yarns'),
      ...SLOTS.map(([slot, name]) => el('div', { class: 'dialog-field' },
        name,
        el('div', { class: 'swatches' }, p.yarns.map(yarn => el('button', {
          type: 'button',
          class: 'swatch',
          title: `${name}: ${yarn.label}`,
          style: `--yarn: ${yarn.color}; --ink: ${textColorFor(yarn.color)}`,
          'aria-pressed': String(pair[slot] === yarn.id),
          onclick: () => store.commit(p => assignYarn(pairOf(p), slot, yarn.id)),
        }, yarn.label))),
      )),
      el('div', { class: 'dialog-actions' },
        el('button', { type: 'button', onclick: swap }, 'swap'),
        target && el('button', { type: 'button', class: 'danger', onclick: remove }, 'delete'),
      ),
    )
  }

  function swap() {
    store.commit(p => {
      const pair = pairOf(p)
      const { off, on } = pair
      pair.off = on
      pair.on = off
    })
  }

  function remove() {
    store.commit(p => p.chunks.splice(p.chunks.indexOf(target), 1))
  }

  return function open(chunk, x, y) {
    target = chunk
    render()
    showAt(popover, x + 8, y - 16)
  }
}
