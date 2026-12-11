// Resizable pane sizes (a CSS variable on the body), remembered across sessions.

import { clamp } from './util.js'

// `variable`: the CSS variable holding the width (or height, `axis` 'y');
// `key`: its storage key; `active`: whether the handle resizes it now;
// `measure`: the size the variable holds, if not the pane's.
export function initResize(handle, pane, { variable, key, min, maxRatio, axis = 'x', active = () => true, measure = null }) {
  const client = axis === 'x' ? 'clientX' : 'clientY'
  const size = measure ?? (() => pane.getBoundingClientRect()[axis === 'x' ? 'width' : 'height'])
  restore()
  addEventListener('resize', () => {
    if (active() && document.body.style.getPropertyValue(variable)) apply(size())
  })

  let drag = null
  handle.addEventListener('pointerdown', event => {
    if (!active()) return
    drag = { x: event[client], width: size() }
    handle.setPointerCapture(event.pointerId)
    handle.classList.add('dragging')
  })
  handle.addEventListener('pointermove', event => {
    if (drag) apply(drag.width + event[client] - drag.x)
  })
  handle.addEventListener('pointerup', () => {
    if (!drag) return
    drag = null
    handle.classList.remove('dragging')
    save(size())
  })
  handle.addEventListener('dblclick', () => {
    if (!active()) return
    document.body.style.removeProperty(variable)
    save(null)
  })

  function apply(width) {
    const max = Math.max(min, (axis === 'x' ? innerWidth : innerHeight) * maxRatio)
    document.body.style.setProperty(variable, `${Math.round(clamp(width, min, max))}px`)
  }

  function restore() {
    try {
      const width = Number(localStorage.getItem(key))
      if (width) apply(width)
    } catch {
      // Storage unavailable: keep the default width.
    }
  }

  function save(width) {
    try {
      if (width == null) localStorage.removeItem(key)
      else localStorage.setItem(key, String(Math.round(width)))
    } catch {
      // Storage unavailable: the width is not remembered.
    }
  }
}
