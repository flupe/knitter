// Fractal Perlin noise, optionally seamless across the columns.
//
// The lattice can repeat every `period` cells horizontally, so that the noise
// wraps round the knitting without a seam (without one, it repeats every 256
// cells, far beyond the knitting's width); octaves double both the frequency
// and the period, which stays a whole number.

// A small seeded generator (mulberry32).
function random(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// A shuffled permutation of 0 … 255, twice over (no wrapping when indexing).
function permutation(seed) {
  const next = random(seed)
  const table = Array.from({ length: 256 }, (_, i) => i)
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(next() * (i + 1))
    ;[table[i], table[j]] = [table[j], table[i]]
  }
  return Uint8Array.from([...table, ...table])
}

const fade = t => t * t * t * (t * (t * 6 - 15) + 10)
const lerp = (a, b, t) => a + (b - a) * t

// The dot product of one of 8 gradients with (x, y).
function gradient(hash, x, y) {
  switch (hash & 7) {
    case 0: return x + y
    case 1: return x - y
    case 2: return -x + y
    case 3: return -x - y
    case 4: return x
    case 5: return -x
    case 6: return y
    default: return -y
  }
}

// One octave, about -1 … 1, repeating every `period` along x.
function perlin(table, x, y, period) {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const fx = x - xi
  const fy = y - yi
  const x0 = ((xi % period) + period) % period
  const x1 = (x0 + 1) % period
  const y0 = yi & 255
  const y1 = (yi + 1) & 255
  const corner = (cx, cy, dx, dy) => gradient(table[table[cx & 255] + cy], dx, dy)
  const u = fade(fx)
  const v = fade(fy)
  return lerp(
    lerp(corner(x0, y0, fx, fy), corner(x1, y0, fx - 1, fy), u),
    lerp(corner(x0, y1, fx, fy - 1), corner(x1, y1, fx - 1, fy - 1), u),
    v,
  )
}

// A noise function of (x, y) in lattice cells, 0 … 1, the lattice repeating
// every `period` cells along x. Each octave halves the amplitude.
export function noise2d({ seed = 1, octaves = 1, period = 4 } = {}) {
  const tables = Array.from({ length: octaves }, (_, i) => permutation(seed * 31 + i))
  let total = 0
  for (let i = 0; i < octaves; i++) total += 0.5 ** i
  return (x, y) => {
    let sum = 0
    for (let i = 0; i < octaves; i++) {
      const frequency = 2 ** i
      sum += perlin(tables[i], x * frequency, y * frequency, period * frequency) * 0.5 ** i
    }
    // Perlin noise rarely leaves -0.7 … 0.7: stretched to fill 0 … 1.
    return Math.max(0, Math.min(1, 0.5 + (sum / total) * 0.75))
  }
}
