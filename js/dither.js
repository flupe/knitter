// Turning grey values into stitches.
//
// A field is a list of rows bottom first, each { v, a }: two Float32Arrays of
// WIDTH values, the grey value (0 black … 1 white) and the opacity (0 … 1) of
// each column. Dithering makes a stitch of every cell at least half opaque:
// dark cells become pattern stitches (or background ones, inverted), the
// others are left transparent.
//
// Methods:
//   - 'floyd-steinberg': error diffusion, from the top row down, alternating
//     direction from row to row, the error spreading across the seam (the
//     columns wrap round, as the knitting does)
//   - 'bayer': an ordered 4 × 4 threshold matrix, tiling the columns evenly
//   - 'threshold': dark below the level, light above
// `level` (0 … 1) moves the threshold: higher, more cells come out dark.

export const METHODS = ['floyd-steinberg', 'bayer', 'threshold']

const BAYER = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
]

// The cells { on, bg } of a dithered field.
export function dither(field, { method = 'floyd-steinberg', level = 0.5, invert = false } = {}) {
  const width = field[0]?.v.length ?? 0
  const dark = field.map(() => new Uint8Array(width))
  const opaque = field.map(row => row.a.map(alpha => alpha >= 0.5 ? 1 : 0))

  if (method === 'floyd-steinberg') {
    // Errors carried to the current and the next row to process.
    let current = new Float32Array(width)
    let next = new Float32Array(width)
    for (let row = field.length - 1, pass = 0; row >= 0; row--, pass++) {
      const { v } = field[row]
      const step = pass % 2 === 0 ? 1 : -1
      for (let i = 0; i < width; i++) {
        const col = step === 1 ? i : width - 1 - i
        if (!opaque[row][col]) continue
        const value = v[col] + current[col]
        const black = value < level
        dark[row][col] = black ? 1 : 0
        const error = value - (black ? 0 : 1)
        const at = offset => (col + offset * step + width) % width
        current[at(1)] += (error * 7) / 16
        next[at(-1)] += (error * 3) / 16
        next[col] += (error * 5) / 16
        next[at(1)] += error / 16
      }
      current = next
      next = new Float32Array(width)
    }
  } else {
    field.forEach(({ v }, row) => {
      for (let col = 0; col < width; col++) {
        if (!opaque[row][col]) continue
        // Bayer: the level shifted by the matrix, centred on it.
        const threshold = method === 'bayer' ? level + (BAYER[row % 4][col % 4] + 0.5) / 16 - 0.5 : level
        dark[row][col] = v[col] < threshold ? 1 : 0
      }
    })
  }

  return field.map((_, row) => {
    let on = 0
    let bg = 0
    for (let col = 0; col < width; col++) {
      if (!opaque[row][col]) continue
      if (Boolean(dark[row][col]) !== invert) on |= 1 << col
      else bg |= 1 << col
    }
    return { on, bg }
  })
}
