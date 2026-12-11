// Turns the design into the sequence of card rows, applying the optional transforms.

import { pairAt, topRow } from './model.js'
import { composite, designExtent } from './layertree.js'

export function invert(bits, width) {
  return ~bits & ((1 << width) - 1)
}

// Every-other-needle knitting: the left half of the fabric sits on odd needles
// and reads odd card columns, the right half sits on even needles (after
// skipping two) and reads even card columns.
// So card[2k] = design[k] and card[2k + 1] = design[width / 2 + k].
export function interleave(bits, width) {
  const half = width / 2
  let out = 0
  for (let k = 0; k < half; k++) {
    out |= ((bits >> k) & 1) << (2 * k)
    out |= ((bits >> (half + k)) & 1) << (2 * k + 1)
  }
  return out
}

// Double jacquard pass order, by card row (mod 4). The carriage starts on the
// right with the background yarn; all yarn changes happen on the left, so after
// the first pass each yarn knits two passes: one completing the previous design
// row, one starting the next.
//   design row 1: off, on    design row 2: on, off    design row 3: off, on ...
const DOUBLE_JACQUARD_PASSES = ['off', 'on', 'on', 'off']

// Design rows on the card, from the rows painted (or assigned yarns) and the options.
export function cardHeight(p, painted) {
  const options = p.options
  const perRow = options.doubleJacquard ? 2 : 1
  const assigned = Math.max(0, ...p.chunks.map(chunk => chunk.end))
  let height = Math.max(painted, assigned)
  if (height > 0) {
    height += options.padRows
    while (height * perRow < options.minRows) height++
    if (options.roundEven && (height * perRow) % 2) height++
    // The pass order repeats every 2 design rows: a loop must close on that cycle.
    if (options.doubleJacquard && options.loop && height % 2) height++
  }
  return height
}

// `design` must cover the `height` rows: infinite repeats fill the whole card.
export function buildCard(p, design, height) {
  if (!design) {
    height = cardHeight(p, designExtent(p))
    design = composite(p, height)
  }
  height ??= cardHeight(p, topRow(design) + 1)
  const options = p.options
  const perRow = options.doubleJacquard ? 2 : 1

  const rows = []
  for (let index = 0; index < height * perRow; index++) {
    const source = Math.floor(index / perRow)
    const pair = pairAt(p, source)
    const stitches = design[source] ?? 0
    const slot = options.doubleJacquard ? DOUBLE_JACQUARD_PASSES[index % 4] : null
    let bits = slot === 'off' ? invert(stitches, p.width) : stitches
    if (options.interleave) bits = interleave(bits, p.width)
    rows.push({ bits, source, yarns: slot ? [pair[slot]] : [pair.off, pair.on] })
  }

  return {
    rows,
    width: p.width,
    designHeight: height,
    rowsPerDesignRow: perRow,
    loop: options.loop,
    labelOffset: options.labelOffset,
  }
}
