import * as store from './state.js'
import { TOOLS, editing, onToolsChange, setTool, setOpaque, toolAvailable, currentTool } from './tools.js'
import { el } from './dom.js'

const HINTS = {
  draw: 'pattern yarn · right-drag or alt / ctrl + drag: background yarn',
  erase: 'transparent: the layers below show',
  select: 'drag a rectangle · del clears · esc deselects',
  move: 'drag or arrows · the selection, or the whole layer',
}

const NEEDS = {
  draw: 'Needs a layer selected',
  erase: 'Needs a layer selected',
  select: 'Needs a layer selected',
}

export function initToolbar(root) {
  const buttons = TOOLS.map(({ tool, key }) => el('button', {
    type: 'button',
    onclick: () => setTool(tool),
  }, `${tool} `, el('kbd', {}, key.toUpperCase())))
  const opaque = el('input', { type: 'checkbox', onchange: () => setOpaque(opaque.checked) })
  const option = el('label', { class: 'toolbar-option', title: 'Moving also moves the background, replacing what is under it' }, opaque, 'opaque')
  const hint = el('span', { class: 'toolbar-hint' })
  root.append(...buttons, option, hint)

  onToolsChange(render)
  store.subscribe(render)
  render()

  // Tools that cannot act on the selected node are greyed out.
  function render() {
    const p = store.pattern()
    const current = currentTool(p)
    TOOLS.forEach(({ tool }, index) => {
      const available = toolAvailable(p, tool)
      buttons[index].disabled = !available
      buttons[index].title = available ? '' : NEEDS[tool]
      buttons[index].setAttribute('aria-pressed', String(tool === current))
    })
    option.hidden = current !== 'move'
    opaque.checked = editing.opaque
    hint.textContent = current ? HINTS[current] : `${editing.tool} needs ${NEEDS[editing.tool].replace(/^Needs /, '')}`
  }
}
