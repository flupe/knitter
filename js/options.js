// Binds a form's named inputs to the pattern: `name` to its name, any other
// to the option of the same name.

import * as store from './state.js'

export function bindOptions(form) {
  form.addEventListener('submit', event => event.preventDefault())
  form.addEventListener('input', onInput)
  store.subscribe(sync)
  sync()

  function onInput(event) {
    const input = event.target
    if (input.name === 'name') {
      store.change(p => {
        p.name = input.value
      })
      return
    }
    if (!(input.name in store.pattern().options)) return
    const value = input.type === 'checkbox' ? input.checked : Math.round(input.valueAsNumber)
    if (Number.isNaN(value)) return
    store.commit(p => {
      p.options[input.name] = typeof value === 'number' ? Math.max(0, value) : value
    })
  }

  function sync() {
    const p = store.pattern()
    for (const input of form.elements) {
      if (!input.name || input === document.activeElement) continue
      if (input.name === 'name') input.value = p.name
      else if (input.type === 'checkbox') input.checked = p.options[input.name]
      else input.value = p.options[input.name]
    }
  }
}
