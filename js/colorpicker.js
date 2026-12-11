// A saturation/value field, a hue strip and a hex field.

import { el } from './dom.js'
import { clamp, hexToHsv, hsvToHex } from './util.js'

const HEX = /^#?([0-9a-f]{6})$/i

export function colorPicker(onchange) {
  let hsv = { h: 0, s: 0, v: 0 }

  const fieldThumb = el('div', { class: 'cp-thumb' })
  const field = el('div', { class: 'cp-field' }, fieldThumb)
  const hueThumb = el('div', { class: 'cp-thumb' })
  const hue = el('div', { class: 'cp-hue' }, hueThumb)
  const hex = el('input', {
    class: 'cp-hex',
    maxLength: 7,
    spellcheck: false,
    oninput: () => {
      const match = HEX.exec(hex.value.trim())
      if (match) update(hexToHsv(`#${match[1].toLowerCase()}`))
    },
    onchange: () => render(),
  })

  track(field, (x, y) => update({ ...hsv, s: x, v: 1 - y }))
  track(hue, x => update({ ...hsv, h: x * 360 }))

  function render() {
    field.style.setProperty('--hue', `hsl(${hsv.h} 100% 50%)`)
    fieldThumb.style.left = `${hsv.s * 100}%`
    fieldThumb.style.top = `${(1 - hsv.v) * 100}%`
    hueThumb.style.left = `${hsv.h / 360 * 100}%`
    if (document.activeElement !== hex) hex.value = hsvToHex(hsv)
  }

  function update(next) {
    hsv = next
    render()
    onchange(hsvToHex(hsv))
  }

  return {
    node: el('div', { class: 'color-picker' }, field, hue, el('label', { class: 'cp-hex-row' }, 'hex', hex)),
    // Ignores values the current state already produces, so that the hue
    // survives greys and black.
    set(value) {
      if (hsvToHex(hsv) === value) return
      hsv = hexToHsv(value)
      render()
    },
  }
}

// Reports pointer positions over an area as fractions, while pressed.
function track(area, fn) {
  const report = event => {
    const box = area.getBoundingClientRect()
    fn(clamp((event.clientX - box.left) / box.width, 0, 1), clamp((event.clientY - box.top) / box.height, 0, 1))
  }
  area.addEventListener('pointerdown', event => {
    area.setPointerCapture(event.pointerId)
    report(event)
  })
  area.addEventListener('pointermove', event => {
    if (area.hasPointerCapture(event.pointerId)) report(event)
  })
}
