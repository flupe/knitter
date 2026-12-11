// Physical punchcard: geometry and SVG rendering.
//
// The card is drawn as the design looks (no mirroring), card row 0 at the bottom.
// All dimensions are in millimetres.

import { escapeXml, mod } from './util.js'

// Standard Brother-style 24 stitch card (also fits the Erka 25 / Singer Memomatic family).
// TODO: check against a real card.
export const CARD_SPEC = {
  columns: 24,
  width: 142,
  colPitch: 4.5,          // between hole centres, horizontally
  rowPitch: 5,            // between hole centres, vertically
  holeDiameter: 3.5,
  firstColumnX: 19.25,    // left edge to the centre of the first column
  sprocketDiameter: 3,
  sprocketInset: 6.5,     // side edges to the centre of the sprocket holes
  endMargin: 2.5,         // card beyond the first and last rows
  overlapRows: 2,         // looping card: first rows repeated at the end, to overlap when joined
  tailRows: 2,            // non-looping card: blank rows after the yarn labels
  cornerRadius: 3,
  fontSize: 2.6,
  numberX: 12.75,         // centre of the row numbers (left margin)
  labelX: 129.5,          // centre of the yarn labels (right margin)
}

// Lays the card rows out on the physical card: adds the overlap or tail rows,
// and places each row's number and yarn label `labelOffset` rows above it,
// where they are visible while that row is being knitted.
export function layoutCard(card, spec = CARD_SPEC) {
  const count = card.rows.length
  if (!count) return { spec, rows: [], total: 0, height: 0 }

  const at = index => card.loop ? card.rows[mod(index, count)] : card.rows[index]
  const total = count + (card.loop ? spec.overlapRows : card.labelOffset + spec.tailRows)
  const rows = []
  for (let index = 0; index < total; index++) {
    const row = at(index)
    const labelIndex = index - card.labelOffset
    const labelled = at(labelIndex)
    const previous = at(labelIndex - 1)
    rows.push({
      bits: row?.bits ?? 0,
      number: labelled ? mod(labelIndex, count) + 1 : null,
      source: row?.source ?? null,
      overlap: card.loop && (index < spec.overlapRows || index >= count),
      yarns: labelled?.yarns ?? null,
      changed: Boolean(labelled) && String(labelled.yarns) !== String(previous?.yarns),
    })
  }
  return { spec, rows, total, height: total * spec.rowPitch + 2 * spec.endMargin }
}

// Row index (0 = bottom) to the y of its centre.
export function rowY(layout, index) {
  return layout.spec.endMargin + (layout.total - 1 - index + 0.5) * layout.spec.rowPitch
}

const round = value => +value.toFixed(3)

// mode 'preview' relies on the page stylesheet; mode 'cut' is a standalone
// file with outlines only, as expected by cutting machines.
export function cardSvg(layout, { yarns, mode = 'preview', labels = true }) {
  const { spec, rows } = layout
  const cut = mode === 'cut'
  const outline = cut ? ' fill="none" stroke="#000" stroke-width="0.25"' : ''
  const width = round(spec.width)
  const height = round(layout.height)
  const columnX = col => round(spec.firstColumnX + col * spec.colPitch)
  const label = id => escapeXml(yarns.get(id)?.label ?? '?')

  const out = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}mm" height="${height}mm" viewBox="0 0 ${width} ${height}">`,
    `<rect class="card" width="${width}" height="${height}" rx="${spec.cornerRadius}"${outline}/>`,
  ]

  if (!cut) {
    rows.forEach((row, index) => {
      if (!row.overlap) return
      const y = round(rowY(layout, index) - spec.rowPitch / 2)
      out.push(`<rect class="overlap" y="${y}" width="${width}" height="${spec.rowPitch}"/>`)
    })
  }

  out.push(`<g class="holes"${outline}>`)
  rows.forEach((row, index) => {
    const y = round(rowY(layout, index))
    for (let col = 0; col < spec.columns; col++) {
      if ((row.bits >> col) & 1) out.push(`<circle cx="${columnX(col)}" cy="${y}" r="${spec.holeDiameter / 2}"/>`)
    }
  })
  out.push('</g>')

  out.push(`<g class="sprockets"${outline}>`)
  rows.forEach((row, index) => {
    const y = round(rowY(layout, index))
    for (const x of [spec.sprocketInset, spec.width - spec.sprocketInset]) {
      out.push(`<circle cx="${round(x)}" cy="${y}" r="${spec.sprocketDiameter / 2}"/>`)
    }
  })
  out.push('</g>')

  if (labels) {
    const baseline = index => round(rowY(layout, index) + spec.fontSize * 0.35)
    out.push(`<g class="labels" font-family="sans-serif" font-size="${spec.fontSize}" text-anchor="middle"${cut ? ' fill="#000"' : ''}>`)
    rows.forEach((row, index) => {
      if (row.number != null) {
        out.push(`<text class="row-number" x="${spec.numberX}" y="${baseline(index)}">${row.number}</text>`)
      }
      if (row.yarns) {
        const text = row.yarns.map(label).join('/')
        out.push(`<text class="yarn-label${row.changed ? '' : ' same'}" x="${spec.labelX}" y="${baseline(index)}">${text}</text>`)
      }
    })
    out.push('</g>')
  }

  out.push('</svg>')
  return out.join('\n')
}
