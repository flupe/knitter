// Side panel: pattern file actions (save, open, clear).

import * as store from './state.js'
import { download } from './dom.js'
import { filename } from './punchcard.js'
import { clearLayers } from './model.js'
import { walk } from './layertree.js'
import { embedImages, storeImages } from './images.js'

export function initPanel(root) {
  const fileInput = root.querySelector('#import-file')

  root.addEventListener('click', onAction)
  fileInput.addEventListener('change', onImport)

  function onAction(event) {
    const action = event.target.closest('[data-action]')?.dataset.action
    if (action === 'export-json') exportJson()
    else if (action === 'import') fileInput.click()
    else if (action === 'clear') {
      store.commit(p => {
        clearLayers(p)
        p.chunks = []
      })
    }
  }

  // The images used by image layers are embedded in the file.
  async function exportJson() {
    const p = store.pattern()
    const keys = [...walk(p.layers)].map(entry => entry.node).filter(node => node.kind === 'image').map(node => node.image)
    const images = await embedImages(keys)
    const data = Object.keys(images).length ? { ...p, images } : p
    download(`${filename(p)}.knit.json`, 'application/json', JSON.stringify(data, null, 2))
  }

  async function onImport() {
    const file = fileInput.files[0]
    fileInput.value = ''
    if (!file) return
    try {
      const data = JSON.parse(await file.text())
      await storeImages(data.images)
      delete data.images
      store.replace(data)
    } catch (error) {
      alert(`Could not open ${file.name}: ${error.message}`)
    }
  }
}
