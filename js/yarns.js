// The yarn swatch: a box per yarn, its label inside. Click to edit it.

import * as store from './state.js'
import { addYarn } from './model.js'
import { el, textColorFor } from './dom.js'

export function initYarns(root, { openEditor }) {
  const list = el('div', { class: 'yarn-list' })
  const add = el('button', {
    type: 'button',
    class: 'swatch add-yarn',
    title: 'Add a yarn',
    onclick: () => store.commit(addYarn),
  }, '+')
  root.append(list)

  let signature = null
  store.subscribe(render)
  render()

  function render() {
    const p = store.pattern()
    const ids = p.yarns.map(yarn => yarn.id).join()
    if (ids !== signature) {
      signature = ids
      list.replaceChildren(...p.yarns.map(yarn => swatch(yarn.id)), add)
    }
    p.yarns.forEach((yarn, index) => {
      const node = list.children[index]
      node.textContent = yarn.label
      node.style.setProperty('--yarn', yarn.color)
      node.style.setProperty('--ink', textColorFor(yarn.color))
    })
  }

  function swatch(id) {
    return el('button', {
      type: 'button',
      class: 'swatch',
      onclick: event => {
        const box = event.currentTarget.getBoundingClientRect()
        openEditor(id, box.right + 8, box.top)
      },
    })
  }
}
