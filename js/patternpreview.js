// The preview pane: the whole design (card rows only, repeats included) as
// wide as the pane, without grid lines, scrolling if taller than the window.
// The rows visible in the editor are outlined: drag the outline, or press
// anywhere on the image, to scroll the editor.
// Drawn in device pixels with cell edges rounded, so cells never blur or leave seams.

import * as store from './state.js'
import { pairAt, yarnById } from './model.js'
import { derived } from './derived.js'
import { ROW_RATIO, view, onRender, rowHeight, scrollTo, scrollToRow, localPoint, localDelta, columnsMirrored } from './view.js'
import { clamp } from './util.js'

export function initPatternPreview(scroller) {
  const canvas = scroller.querySelector('canvas')
  const frameBox = scroller.querySelector('.preview-frame')
  const marker = scroller.querySelector('.preview-window')
  const empty = scroller.querySelector('.preview-empty')
  let frame = 0
  let drag = null   // { y, scroll }: pointer and editor scroll at the start

  canvas.addEventListener('pointerdown', event => {
    if (event.button !== 0) return
    const { card } = derived()
    // In the canvas's own coordinates: the pane may be turned on screen.
    const height = canvas.clientHeight
    const row = Math.floor((height - localPoint(canvas, event).y) / height * card.designHeight)
    scrollToRow(clamp(row, 0, card.designHeight - 1))
    startDrag(event)
  })
  marker.addEventListener('pointerdown', event => {
    if (event.button === 0) startDrag(event)
  })
  marker.addEventListener('pointermove', event => {
    if (!drag) return
    // Editor pixels per preview pixel.
    const ratio = derived().card.designHeight * rowHeight() / canvas.clientHeight
    scrollTo(drag.scroll - localDelta(event.clientX - drag.x, event.clientY - drag.y).y * ratio)
  })
  marker.addEventListener('pointerup', endDrag)
  marker.addEventListener('pointercancel', endDrag)

  store.subscribe(schedule)
  new ResizeObserver(schedule).observe(scroller)
  onRender(placeMarker)
  // Mirrored with the editor (a view setting: the pattern is unchanged).
  onRender(() => {
    canvas.style.transform = columnsMirrored() ? 'scaleX(-1)' : ''
  })
  render()

  // The marker captures the pointer, even when the press was on the canvas.
  function startDrag(event) {
    event.preventDefault()
    drag = { x: event.clientX, y: event.clientY, scroll: view.scroll }
    marker.setPointerCapture(event.pointerId)
    marker.classList.add('dragging')
  }

  function endDrag() {
    drag = null
    marker.classList.remove('dragging')
  }

  function schedule() {
    if (frame) return
    frame = requestAnimationFrame(() => {
      frame = 0
      render()
    })
  }

  function render() {
    const p = store.pattern()
    const { rows: design, card } = derived()
    const rows = card.designHeight
    frameBox.hidden = rows === 0
    empty.hidden = rows > 0
    if (!rows) return

    const columns = p.width * (p.options.showRepeats ? p.options.repeats + 1 : 1)
    const style = getComputedStyle(scroller)
    const cssWidth = scroller.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
    const cssHeight = rows * (cssWidth / columns) * ROW_RATIO
    canvas.style.width = `${cssWidth}px`
    canvas.style.height = `${cssHeight}px`

    const width = Math.round(cssWidth * devicePixelRatio)
    const height = Math.round(cssHeight * devicePixelRatio)
    if (width <= 0 || height <= 0) return
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')

    const x = col => Math.round(col * width / columns)
    const y = row => height - Math.round(row * height / rows)
    for (let row = 0; row < rows; row++) {
      const pair = pairAt(p, row)
      const off = yarnById(p, pair.off).color
      const on = yarnById(p, pair.on).color
      const bits = design[row] ?? 0
      const top = y(row + 1)
      const bottom = y(row)
      for (let col = 0; col < columns; col++) {
        ctx.fillStyle = (bits >> (col % p.width)) & 1 ? on : off
        ctx.fillRect(x(col), top, x(col + 1) - x(col), bottom - top)
      }
    }
    placeMarker()
  }

  // Outlines the design rows visible in the editor (fractional rows, so it
  // moves smoothly), and keeps the outline in view in the pane.
  function placeMarker() {
    const rows = derived().card.designHeight
    if (!rows) return
    const per = rowHeight()
    const low = clamp((view.scroll - view.height / 2) / per, 0, rows)
    const high = clamp((view.scroll + view.height / 2) / per, 0, rows)
    marker.hidden = high <= low
    if (marker.hidden) return
    marker.style.top = `${(rows - high) / rows * 100}%`
    marker.style.height = `${(high - low) / rows * 100}%`

    const top = frameBox.offsetTop + marker.offsetTop
    const bottom = top + marker.offsetHeight
    if (top < scroller.scrollTop) scroller.scrollTop = top - 8
    else if (bottom > scroller.scrollTop + scroller.clientHeight) scroller.scrollTop = bottom - scroller.clientHeight + 8
  }
}
