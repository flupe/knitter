import * as store from './state.js'
import { topRow } from './model.js'
import { derived } from './derived.js'
import { initLayers } from './layers.js'
import { view, invalidate, onRender, rowHeight, rowPosition, scrollBy, scrollTo, scrollToRow, zoomAt, panBy, localPoint, localDelta } from './view.js'
import { initEditor } from './editor.js'
import { initGutter } from './gutter.js'
import { initPicker } from './picker.js'
import { initYarns } from './yarns.js'
import { initYarnEditor } from './yarneditor.js'
import { initPanel } from './panel.js'
import { initPatternPreview } from './patternpreview.js'
import { initPunchcard } from './punchcard.js'
import { initToolbar } from './toolbar.js'
import { bindOptions } from './options.js'
import { initResize } from './resize.js'
import { initFields } from './fields.js'
import { TOOLS, editing, onToolsChange, setTool, select, nudgeSelection, nudgeNode, deleteSelection, selectLayer, setRaw, currentTool } from './tools.js'

const LINE_HEIGHT = 16
const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }

const board = document.getElementById('board')
const punchcard = document.getElementById('punchcard')
const openPicker = initPicker(document.getElementById('picker'))
const openEditor = initYarnEditor(document.getElementById('yarn-editor'))

initYarns(document.getElementById('yarns'), { openEditor })
initLayers(document.getElementById('layers'))
initGutter(document.getElementById('gutter'), { openPicker })
initEditor(document.getElementById('grid'), document.getElementById('selection-layer'))
initPanel(document.querySelector('.side-panel'))
initResize(document.getElementById('resize-handle'), document.querySelector('.side-panel'), {
  variable: '--side-width', key: 'knitter:side-width', min: 240, maxRatio: 0.5,
})
// The preview pane: a column, or a strip above the board when turned.
initResize(document.getElementById('preview-resize-handle'), document.querySelector('.preview-pane'), {
  variable: '--preview-width', key: 'knitter:preview-width', min: 80, maxRatio: 0.4, active: () => !view.rotated,
})
// Turned, its bottom edge sets the same width (the strip's height, less the heading).
initResize(document.getElementById('preview-resize-handle'), document.querySelector('.preview-pane'), {
  variable: '--preview-width', key: 'knitter:preview-width', min: 80, maxRatio: 0.5, axis: 'y', active: () => view.rotated,
  measure: () => document.querySelector('.preview-area').getBoundingClientRect().height + 2,
})
initPatternPreview(document.getElementById('preview-scroll'))
initPunchcard(document.getElementById('punchcard'))
initFields()
initToolbar(document.getElementById('toolbar'))
for (const form of document.querySelectorAll('form.options')) bindOptions(form)

store.subscribe(invalidate)
store.subscribe(updateTitle)
updateTitle()
onToolsChange(invalidate)

// The view (zoom, pan, and the row in the middle of the board, which keeps
// its place whatever the window's height) is remembered across reloads.
const VIEW_KEY = 'knitter:view'

// The board and preview turned a quarter clockwise, and mirrored (see
// view.rotated and view.flipped).
function setView(changes) {
  Object.assign(view, changes)
  document.body.classList.toggle('rotated', view.rotated)
  document.body.classList.toggle('flipped', view.flipped)
  invalidate()
}
let viewRestored = false
let viewTimer = 0

function restoreView() {
  viewRestored = true
  try {
    const saved = JSON.parse(localStorage.getItem(VIEW_KEY))
    if (!saved) return
    if (Number.isFinite(saved.cell)) view.cell = Math.max(8, Math.min(48, Math.round(saved.cell)))
    if (Number.isFinite(saved.panX)) view.panX = saved.panX
    setView({ flipped: saved.flipped === true, rotated: saved.rotated === true })
    if (Number.isFinite(saved.row)) scrollTo(saved.row * rowHeight())
  } catch {
    // A bad entry: the default view.
  }
}

onRender(() => {
  if (!viewRestored) return
  clearTimeout(viewTimer)
  viewTimer = setTimeout(() => {
    const saved = { cell: view.cell, panX: view.panX, flipped: view.flipped, rotated: view.rotated, row: rowPosition(view.height / 2) }
    localStorage.setItem(VIEW_KEY, JSON.stringify(saved))
  }, 300)
})

new ResizeObserver(() => {
  view.height = board.clientHeight
  // Once the board's height is known: the middle row depends on it.
  if (!viewRestored && view.height > 0) restoreView()
  invalidate()
}).observe(board)

board.addEventListener('wheel', event => {
  event.preventDefault()
  const lines = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? LINE_HEIGHT : 1
  if (event.ctrlKey) {
    zoomAt(-Math.sign(event.deltaY), localPoint(board, event).y)
    return
  }
  // The board moves on screen the way the wheel goes, however it is turned.
  // Shift turns the wheel sideways; trackpads scroll both ways.
  const [dx, dy] = event.shiftKey ? [event.deltaX || event.deltaY, 0] : [event.deltaX, event.deltaY]
  const moved = localDelta(-dx * lines, -dy * lines)
  if (moved.x) panBy(moved.x)
  if (moved.y) scrollBy(moved.y)
}, { passive: false })

// Panning: drag with Space held, or with the middle button. Handled before
// the editor and gutter see the press.
let spaceHeld = false
let pan = null   // { x, y } of the last pointer position
board.addEventListener('pointerdown', event => {
  if (!(spaceHeld && event.button === 0) && event.button !== 1) return
  event.preventDefault()
  event.stopPropagation()
  pan = { x: event.clientX, y: event.clientY }
  board.setPointerCapture(event.pointerId)
  board.classList.add('panning', 'dragging')
}, { capture: true })
board.addEventListener('pointermove', event => {
  if (!pan) return
  event.stopPropagation()
  const moved = localDelta(event.clientX - pan.x, event.clientY - pan.y)
  panBy(moved.x)
  scrollBy(moved.y)
  pan = { x: event.clientX, y: event.clientY }
}, { capture: true })
for (const type of ['pointerup', 'pointercancel']) {
  board.addEventListener(type, event => {
    if (!pan) return
    event.stopPropagation()
    pan = null
    board.classList.remove('dragging')
    if (!spaceHeld) board.classList.remove('panning')
  }, { capture: true })
}
// No autoscroll on middle-click: the middle button pans.
board.addEventListener('mousedown', event => {
  if (event.button === 1) event.preventDefault()
})
addEventListener('keyup', event => {
  if (event.key !== ' ') return
  spaceHeld = false
  if (!pan) board.classList.remove('panning')
})
addEventListener('blur', () => {
  spaceHeld = false
  board.classList.remove('panning')
})

addEventListener('keydown', event => {
  if (event.target.closest?.('input, textarea, select')) return
  if (event.key === 'Escape' && document.querySelector(':popover-open')) return
  const mod = event.ctrlKey || event.metaKey
  const key = event.key.toLowerCase()
  const shortcut = TOOLS.find(entry => entry.key === key)
  if (event.key === ' ') {
    // Held for panning; not passed on (it would press the focused button).
    event.preventDefault()
    spaceHeld = true
    board.classList.add('panning')
    return
  }
  // Ctrl + Alt + F: the view mirrored; Ctrl + Alt + R: turned (by their
  // codes: Alt may change the key).
  if (mod && event.altKey && event.code === 'KeyF') {
    event.preventDefault()
    setView({ flipped: !view.flipped })
  } else if (mod && event.altKey && event.code === 'KeyR') {
    event.preventDefault()
    setView({ rotated: !view.rotated })
  } else if (mod && key === 'z') store[event.shiftKey ? 'redo' : 'undo']()
  else if (mod && key === 'y') store.redo()
  else if (mod && key === 'a') selectLayer()
  else if (mod) return
  else if (key === 'p') punchcard.togglePopover()
  else if (key === 'u') setRaw(!editing.raw)
  else if (shortcut) setTool(shortcut.tool)
  else if (editing.selection && event.key === 'Escape') select(null)
  else if (editing.selection && (event.key === 'Delete' || event.key === 'Backspace')) deleteSelection()
  else if (editing.selection && ARROWS[event.key]) nudgeSelection(...ARROWS[event.key])
  else if (currentTool() === 'move' && ARROWS[event.key]) nudgeNode(...ARROWS[event.key])
  else if (event.key === 'Home') {
    scrollTo(0)
    view.panX = 0
  }
  else if (event.key === 'End') scrollToRow(topRow(derived().rows))
  else if (event.key === 'PageUp') scrollBy(view.height * 0.8)
  else if (event.key === 'PageDown') scrollBy(-view.height * 0.8)
  else return
  event.preventDefault()
})

function updateTitle() {
  document.title = `knitter - ${store.pattern().name.trim() || 'untitled'}`
}
