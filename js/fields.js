// Number fields and sliders, everywhere in the page.
//
// A number field can be dragged up (more) or down (less) instead of typed
// in: by its step (or a tenth of a unit for 'any', a unit over wide ranges)
// every DRAG_PX pixels; Shift: ten times faster, Alt: ten times slower. A
// click without dragging focuses it as usual.
//
// Both count as one gesture (one undo step) from press to release.
//
// Also works round Firefox's styleable selects (see onOptionPress).

import * as store from './state.js'

const DRAG_PX = 4
const THRESHOLD = 3

export function initFields(root = document) {
  root.addEventListener('pointerdown', onDown)
  root.addEventListener('pointerdown', onOptionPress, { capture: true })
  root.addEventListener('input', onSelectChange, { capture: true })
  root.addEventListener('change', onSelectChange, { capture: true })
  // Sliders: one undo step per drag (or per key press).
  root.addEventListener('pointerdown', event => {
    if (event.target.matches?.('input[type="range"]')) startGesture(event.target)
  }, { capture: true })
}

// Firefox's styleable selects (appearance: base-select, experimental as of
// version 155) close on the press on an option, before choosing it: the
// press chooses it here, as a choice would (input, then change). A browser
// then choosing it too gets its change stopped.
let pressed = null

function onOptionPress(event) {
  const option = event.target.closest?.('option')
  const select = option?.closest('select')
  if (event.button !== 0 || !select || option.disabled || option.hidden) return
  if (getComputedStyle(select).appearance !== 'base-select') return
  pressed = { select, value: option.value, at: performance.now() }
  if (select.value === option.value) return
  select.value = option.value
  select.dispatchEvent(new Event('input', { bubbles: true }))
  select.dispatchEvent(new Event('change', { bubbles: true }))
}

function onSelectChange(event) {
  if (!event.isTrusted || pressed?.select !== event.target) return
  const repeated = performance.now() - pressed.at < 300
  if (event.type === 'change') pressed = null
  if (repeated) event.stopImmediatePropagation()
}

function startGesture(input) {
  store.beginGesture()
  const end = () => {
    store.endGesture()
    removeEventListener('pointerup', end)
    removeEventListener('pointercancel', end)
  }
  addEventListener('pointerup', end)
  addEventListener('pointercancel', end)
  input.addEventListener('change', end, { once: true })
}

function increment(input) {
  const step = Number(input.step)
  if (step > 0) return step
  const range = Number(input.max) - Number(input.min)
  return Number.isFinite(range) && range <= 30 ? 0.1 : 1
}

function decimals(value) {
  const text = String(value)
  return text.includes('.') ? text.length - text.indexOf('.') - 1 : 0
}

function onDown(event) {
  const input = event.target
  if (event.button !== 0 || !input.matches?.('input[type="number"]') || input.disabled) return
  const start = { y: event.clientY, value: input.valueAsNumber || 0 }
  let dragging = false

  const onMove = move => {
    const dy = start.y - move.clientY
    if (!dragging) {
      if (Math.abs(dy) < THRESHOLD) return
      dragging = true
      store.beginGesture()
      input.blur()
      document.body.classList.add('dragging-number')
      try {
        input.setPointerCapture(move.pointerId)
      } catch {
        // Not capturable (the pointer is gone): the drag ends with it.
      }
    }
    move.preventDefault()
    const speed = move.shiftKey ? 10 : move.altKey ? 0.1 : 1
    const step = increment(input) * speed
    let value = start.value + Math.round(dy / DRAG_PX) * step
    if (input.min !== '') value = Math.max(Number(input.min), value)
    if (input.max !== '') value = Math.min(Number(input.max), value)
    const rounded = Number(value.toFixed(Math.max(decimals(step), 0)))
    if (rounded === input.valueAsNumber) return
    input.value = rounded
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }
  const onUp = () => {
    input.removeEventListener('pointermove', onMove)
    input.removeEventListener('pointerup', onUp)
    input.removeEventListener('pointercancel', onUp)
    if (!dragging) return
    document.body.classList.remove('dragging-number')
    store.endGesture()
    input.dispatchEvent(new Event('change', { bubbles: true }))
  }
  input.addEventListener('pointermove', onMove)
  input.addEventListener('pointerup', onUp)
  input.addEventListener('pointercancel', onUp)
}
