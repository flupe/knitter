// The design (visible nodes combined, repeats applied), what the active node
// contributes to it, and the card, recomputed at most once per revision (and
// whenever images finish loading: dither effects sample them).

import { pattern, getRevision } from './state.js'
import { buildCard, cardHeight } from './transforms.js'
import { layoutCard } from './card.js'
import { composite, contribution, designExtent } from './layertree.js'
import { imagesVersion } from './images.js'

let cache = { revision: -1 }

export function derived() {
  const revision = `${getRevision()} ${imagesVersion()}`
  if (cache.revision !== revision) {
    const p = pattern()
    const height = cardHeight(p, designExtent(p))
    const rows = composite(p, height)
    const active = contribution(p, p.active, height)
    const card = buildCard(p, rows, height)
    cache = { revision, rows, active, card, layout: layoutCard(card) }
  }
  return cache
}
