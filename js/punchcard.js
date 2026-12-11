// Punchcard popover: transform and card options, a preview of the card
// (rendered only while open, refreshed on every change), and the SVG export.

import * as store from './state.js'
import { derived } from './derived.js'
import { cardSvg } from './card.js'
import { view, onRender, rowAt } from './view.js'
import { el, download } from './dom.js'
import { clamp } from './util.js'

export function initPunchcard(popover) {
  const info = popover.querySelector('#card-info')
  const preview = popover.querySelector('#card-preview')
  const marker = el('div', { class: 'card-window' })
  let frame = 0

  popover.addEventListener('toggle', event => {
    if (event.newState === 'open') render()
    else preview.replaceChildren()
  })
  // Clicks on the backdrop land on the popover itself, outside its box.
  popover.addEventListener('click', event => {
    if (event.target !== popover) return
    const box = popover.getBoundingClientRect()
    const inside = event.clientX >= box.left && event.clientX <= box.right
      && event.clientY >= box.top && event.clientY <= box.bottom
    if (!inside) popover.hidePopover()
  })
  popover.addEventListener('click', event => {
    if (event.target.closest('[data-action="export-svg"]')) exportSvg()
  })
  store.subscribe(schedule)
  onRender(() => {
    if (isOpen()) placeMarker()
  })

  function isOpen() {
    return popover.matches(':popover-open')
  }

  function schedule() {
    if (frame || !isOpen()) return
    frame = requestAnimationFrame(() => {
      frame = 0
      if (isOpen()) render()
    })
  }

  function render() {
    const p = store.pattern()
    const { card, layout } = derived()

    if (!card.rows.length) {
      info.textContent = 'empty card'
      preview.replaceChildren()
      return
    }
    info.textContent = [
      `${card.rows.length} card rows`,
      `${card.designHeight} design rows`,
      `${(layout.height / 10).toFixed(1)} cm`,
    ].join(' · ')
    preview.innerHTML = cardSvg(layout, { yarns: yarnMap(p) })
    preview.append(marker)
    placeMarker()
  }

  function exportSvg() {
    const p = store.pattern()
    const { layout } = derived()
    if (!layout.total) return
    const svg = cardSvg(layout, { yarns: yarnMap(p), mode: 'cut', labels: p.options.exportLabels })
    download(`${filename(p)}.svg`, 'image/svg+xml', svg)
  }

  // Outlines on the card the rows visible in the editor.
  function placeMarker() {
    const { card, layout } = derived()
    const count = card.rows.length
    const perRow = card.rowsPerDesignRow
    const low = clamp(Math.max(0, rowAt(view.height)) * perRow, 0, count)
    const high = clamp((rowAt(0) + 1) * perRow, 0, count)
    marker.hidden = high <= low
    if (marker.hidden) return

    const { endMargin, rowPitch } = layout.spec
    const top = endMargin + (layout.total - high) * rowPitch
    const bottom = endMargin + (layout.total - low) * rowPitch
    marker.style.top = `${top / layout.height * 100}%`
    marker.style.height = `${(bottom - top) / layout.height * 100}%`
  }
}

export function yarnMap(p) {
  return new Map(p.yarns.map(yarn => [yarn.id, yarn]))
}

export function filename(p) {
  return p.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'pattern'
}
