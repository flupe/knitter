export const clamp = (value, min, max) => Math.min(max, Math.max(min, value))
export const lerp = (a, b, t) => a + (b - a) * t
export const mod = (value, n) => ((value % n) + n) % n

// Rotates a row's columns by `shift`, wrapping around: the pattern is periodic.
export function rotate(bits, shift, width) {
  const n = mod(shift, width)
  return ((bits << n) | (bits >>> (width - n))) & ((1 << width) - 1)
}

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'

export const letter = index => LETTERS[index % LETTERS.length]

// Colours: hex strings (#rrggbb) and { h: 0–360, s: 0–1, v: 0–1 }.

export function hexToHsv(hex) {
  const value = parseInt(hex.slice(1), 16)
  const r = (value >> 16) / 255
  const g = ((value >> 8) & 255) / 255
  const b = (value & 255) / 255
  const max = Math.max(r, g, b)
  const delta = max - Math.min(r, g, b)
  let h = 0
  if (delta && max === r) h = (g - b) / delta
  else if (delta && max === g) h = (b - r) / delta + 2
  else if (delta) h = (r - g) / delta + 4
  return { h: mod(h * 60, 360), s: max ? delta / max : 0, v: max }
}

export function hsvToHex({ h, s, v }) {
  const channel = n => {
    const k = (n + h / 60) % 6
    return v - v * s * clamp(Math.min(k, 4 - k), 0, 1)
  }
  return '#' + [5, 3, 1].map(n => Math.round(channel(n) * 255).toString(16).padStart(2, '0')).join('')
}

export function escapeXml(text) {
  return String(text).replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`)
}
