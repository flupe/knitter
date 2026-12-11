export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag)
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value)
    else if (key === 'class') node.className = value
    else if (key in node) node[key] = value
    else node.setAttribute(key, value)
  }
  node.append(...children.flat().filter(child => child != null && child !== false))
  return node
}

// Sizes the backing store of a canvas to its CSS box (accounting for the pixel ratio)
// and returns a context drawing in CSS pixels.
export function fitCanvas(canvas) {
  const ratio = devicePixelRatio
  // The layout box: the board may be turned on screen.
  const width = canvas.clientWidth
  const height = canvas.clientHeight
  const pixelWidth = Math.round(width * ratio)
  const pixelHeight = Math.round(height * ratio)
  if (canvas.width !== pixelWidth) canvas.width = pixelWidth
  if (canvas.height !== pixelHeight) canvas.height = pixelHeight
  const ctx = canvas.getContext('2d')
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
  return { ctx, width, height }
}

export function download(filename, type, text) {
  const url = URL.createObjectURL(new Blob([text], { type }))
  el('a', { href: url, download: filename }).click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function textColorFor(hex) {
  const value = parseInt(hex.slice(1), 16)
  const r = value >> 16
  const g = (value >> 8) & 255
  const b = value & 255
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#1b1a18' : '#f3efe6'
}
