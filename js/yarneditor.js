// Popover editing one yarn: colour, label, removal.

import * as store from './state.js'
import { usedYarns, yarnById } from './model.js'
import { colorPicker } from './colorpicker.js'
import { showAt } from './popover.js'
import { el } from './dom.js'

export function initYarnEditor(popover) {
  let id = null
  let editing = false   // the changes of one opening make one undo step

  const title = el('h3')
  const picker = colorPicker(color => update('color', color))
  const label = el('input', {
    class: 'yarn-name',
    maxLength: 3,
    spellcheck: false,
    oninput: () => update('label', label.value),
  })
  const remove = el('button', {
    type: 'button',
    class: 'danger',
    onclick: () => store.commit(p => p.yarns.splice(p.yarns.findIndex(yarn => yarn.id === id), 1)),
  }, 'delete')

  popover.append(
    title,
    picker.node,
    el('label', { class: 'dialog-field' }, 'label', label),
    el('div', { class: 'dialog-actions' }, remove),
  )
  popover.addEventListener('toggle', () => {
    editing = false
  })
  store.subscribe(() => {
    if (popover.matches(':popover-open')) render()
  })

  function update(key, value) {
    if (!editing) {
      store.checkpoint()
      editing = true
    }
    store.change(p => {
      yarnById(p, id)[key] = value
    })
  }

  function render() {
    const p = store.pattern()
    const yarn = yarnById(p, id)
    if (!yarn) {
      popover.hidePopover()
      return
    }
    title.textContent = `yarn ${yarn.label}`
    picker.set(yarn.color)
    if (document.activeElement !== label) label.value = yarn.label
    remove.disabled = usedYarns(p).has(id) || p.yarns.length <= 2
    remove.title = remove.disabled ? 'in use' : ''
  }

  return function open(yarnId, x, y) {
    id = yarnId
    render()
    showAt(popover, x, y)
  }
}
