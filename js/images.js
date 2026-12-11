// Image files used by image layers, kept apart from the pattern: the pattern
// is serialised for every undo step and saved to localStorage, too often and
// too small for images. Nodes refer to an image by the SHA-256 of its bytes;
// the bytes live in IndexedDB (and in memory once loaded). Saved files embed
// the images they use (see `embedImages`, `storeImages`).

import { invalidate, ROW_RATIO } from './view.js'

const DB_NAME = 'knitter'
const STORE = 'images'

const loaded = new Map()   // key → { image: HTMLImageElement | null, failed }
const loading = new Map()  // key → Promise

let database = null
let version = 0   // bumped as images load: what was computed from them is stale

export const imagesVersion = () => version

function loadedChanged() {
  version++
  sampled.clear()
  invalidate()
}

function db() {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(STORE)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  return database
}

async function transact(mode, run) {
  const store = (await db()).transaction(STORE, mode).objectStore(STORE)
  return new Promise((resolve, reject) => {
    const request = run(store)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

const getBlob = key => transact('readonly', store => store.get(key))
const putBlob = (key, blob) => transact('readwrite', store => store.put(blob, key))

async function keyOf(blob) {
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('')
}

function decode(blob) {
  return new Promise((resolve, reject) => {
    const image = new Image()
    const url = URL.createObjectURL(blob)
    image.onload = () => resolve(image)
    image.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('not an image'))
    }
    image.src = url
  })
}

// Stores an image file, resolving to { key, width, height } (its natural size).
export async function addImage(blob) {
  const image = await decode(blob)
  const key = await keyOf(blob)
  await putBlob(key, blob)
  loaded.set(key, { image, failed: false })
  return { key, width: image.naturalWidth, height: image.naturalHeight }
}

// The decoded image, or null while it loads (the editor is redrawn once it
// has) or if it is missing.
export function imageFor(key) {
  const entry = loaded.get(key)
  if (entry) return entry.image
  if (!loading.has(key)) {
    loading.set(key, getBlob(key)
      .then(blob => blob ? decode(blob) : null)
      .catch(() => null)
      .then(image => {
        loaded.set(key, { image, failed: !image })
        loading.delete(key)
        loadedChanged()
      }))
  }
  return null
}

export const isMissing = key => Boolean(loaded.get(key)?.failed)

// { key: data URL } for the given keys, to embed in a saved file.
export async function embedImages(keys) {
  const entries = await Promise.all([...new Set(keys)].map(async key => {
    const blob = await getBlob(key).catch(() => null)
    return blob && [key, await toDataUrl(blob)]
  }))
  return Object.fromEntries(entries.filter(Boolean))
}

// Stores the images embedded in an opened file.
export async function storeImages(images) {
  if (!images || typeof images !== 'object') return
  await Promise.all(Object.entries(images).map(async ([key, url]) => {
    if (typeof url !== 'string' || !url.startsWith('data:image/')) return
    const blob = await (await fetch(url)).blob()
    await putBlob(key, blob)
    loaded.delete(key)
  }))
  loadedChanged()
}

function toDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

// Sampling, for dither effects: an image node's picture as grey values and
// opacities per stitch, { rows: [{ v, a }] } over rows 0 up to its top (or
// null while it loads). The picture is drawn as in the editor (stitches being
// ROW_RATIO as tall as they are wide), at SUPERSAMPLE pixels per stitch each
// way, then averaged. What lies beyond the columns is left out.

const WIDTH = 24
// Pixels per stitch across, and per row up, images are sampled at.
export const SUPERSAMPLE = 4
export const MAX_ROWS = 4000
const sampled = new Map()

export function sampleImage(node) {
  const image = imageFor(node.image)
  if (!image) return null
  const key = JSON.stringify([node.image, node.x, node.y, node.width, node.height, node.rotation, node.flipX, node.flipY])
  let sample = sampled.get(key)
  if (!sample) {
    sample = drawSample(image, node)
    if (sampled.size > 64) sampled.delete(sampled.keys().next().value)
    sampled.set(key, sample)
  }
  return sample
}

function drawSample(image, node) {
  const angle = (node.rotation * Math.PI) / 180
  // In column units: x across, y down (rows are ROW_RATIO tall).
  const halfWidth = node.width / 2
  const halfHeight = (node.height * ROW_RATIO) / 2
  const reach = Math.abs(halfWidth * Math.sin(angle)) + Math.abs(halfHeight * Math.cos(angle))
  const rows = Math.min(MAX_ROWS, Math.max(0, Math.ceil(node.y + reach / ROW_RATIO)))
  if (!rows) return { rows: [] }

  const s = SUPERSAMPLE
  const canvas = document.createElement('canvas')
  canvas.width = WIDTH * s
  canvas.height = rows * s
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  // (col, -row × ROW_RATIO) to canvas pixels, row 0 at the bottom.
  ctx.setTransform(s, 0, 0, s / ROW_RATIO, 0, rows * s)
  ctx.translate(node.x, -node.y * ROW_RATIO)
  ctx.rotate(angle)
  ctx.scale(node.flipX ? -1 : 1, node.flipY ? -1 : 1)
  ctx.drawImage(image, -halfWidth, -halfHeight, halfWidth * 2, halfHeight * 2)

  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const out = []
  for (let row = 0; row < rows; row++) {
    const v = new Float32Array(WIDTH)
    const a = new Float32Array(WIDTH)
    const top = (rows - 1 - row) * s   // canvas rows of this stitch row
    for (let col = 0; col < WIDTH; col++) {
      let light = 0
      let alpha = 0
      for (let y = top; y < top + s; y++) {
        for (let x = col * s; x < col * s + s; x++) {
          const i = (y * canvas.width + x) * 4
          const opacity = data[i + 3] / 255
          // Canvas pixels are not premultiplied once read: weigh by opacity.
          light += opacity * (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255
          alpha += opacity
        }
      }
      a[col] = alpha / (s * s)
      v[col] = alpha > 0 ? light / alpha : 0
    }
    out.push({ v, a })
  }
  return { rows: out }
}
