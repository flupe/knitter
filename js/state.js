// The current pattern, its undo history and its persistence.
//
// Mutations happen in place through `change` (no history) or `commit`
// (snapshot first). The active node (or effect) is not part of the history:
// undo/redo keep it, unless it no longer exists. Interactions spanning many changes (a paint stroke, a
// chunk drag) call `checkpoint` once, then `change` repeatedly. Controls
// that commit on every input (a dragged number, a slider) are wrapped in a
// gesture instead: its commits make one undo step.

import { createPattern, normalize } from './model.js'
import { locate, findEffect } from './layertree.js'

const STORAGE_KEY = 'knitter:pattern'
const HISTORY_LIMIT = 200
const SAVE_DELAY = 300

const listeners = new Set()
const undoStack = []
const redoStack = []

let current = load()
let revision = 0
let saveTimer = 0
let gesture = null   // { checked }: a checkpoint was made for it

export const pattern = () => current
export const getRevision = () => revision

export function subscribe(fn) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export function checkpoint() {
  undoStack.push(JSON.stringify(current))
  if (undoStack.length > HISTORY_LIMIT) undoStack.shift()
  redoStack.length = 0
}

export function change(mutate) {
  mutate(current)
  emit()
}

export function commit(mutate) {
  if (!gesture?.checked) checkpoint()
  if (gesture) gesture.checked = true
  change(mutate)
}

export function beginGesture() {
  gesture = { checked: false }
}

export function endGesture() {
  gesture = null
}

export function replace(data) {
  checkpoint()
  current = normalize(data)
  emit()
}

export const undo = () => restore(undoStack, redoStack)
export const redo = () => restore(redoStack, undoStack)

function restore(from, to) {
  if (!from.length) return
  to.push(JSON.stringify(current))
  const active = current.active
  current = normalize(JSON.parse(from.pop()))
  if (locate(current, active) || findEffect(current, active)) current.active = active
  emit()
}

function emit() {
  revision++
  for (const fn of listeners) fn(current)
  clearTimeout(saveTimer)
  saveTimer = setTimeout(save, SAVE_DELAY)
}

function load() {
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    return normalize(stored ? JSON.parse(stored) : null)
  } catch (error) {
    console.warn('Could not restore the saved pattern', error)
    return createPattern()
  }
}

function save() {
  clearTimeout(saveTimer)
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(current))
  } catch (error) {
    console.warn('Could not save the pattern', error)
  }
}

addEventListener('pagehide', save)
