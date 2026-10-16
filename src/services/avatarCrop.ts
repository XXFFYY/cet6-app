export interface ImageSize { width: number; height: number }
export interface CropPoint { x: number; y: number }
// Offsets and pointer positions are measured in crop diameters, from its center.
// Keeping these independent of CSS pixels preserves the crop on viewport resize.
export interface CropTransform { zoom: number; offsetX: number; offsetY: number }
export const INITIAL_CROP: CropTransform = { zoom: 1, offsetX: 0, offsetY: 0 }
export const AVATAR_SIZE = 160
export const MIN_AVATAR_URL_SIZE = 30 * 1024
export const MAX_AVATAR_URL_SIZE = 80 * 1024

function clamp(value: number, min: number, max: number) { return Math.min(max, Math.max(min, value)) }

export function cropImageSize(image: ImageSize, zoom: number): ImageSize {
  const side = Math.min(image.width, image.height)
  if (!(side > 0) || !Number.isFinite(image.width + image.height)) throw new Error('图片尺寸无效')
  return { width: image.width / side * zoom, height: image.height / side * zoom }
}

export function constrainCrop(image: ImageSize, crop: CropTransform): CropTransform {
  const zoom = clamp(Number.isFinite(crop.zoom) ? crop.zoom : 1, 1, 3)
  const size = cropImageSize(image, zoom)
  const maxX = (size.width - 1) / 2, maxY = (size.height - 1) / 2
  return { zoom,
    offsetX: clamp(Number.isFinite(crop.offsetX) ? crop.offsetX : 0, -maxX, maxX) || 0,
    offsetY: clamp(Number.isFinite(crop.offsetY) ? crop.offsetY : 0, -maxY, maxY) || 0 }
}

export function transformCrop(image: ImageSize, crop: CropTransform, zoom: number,
  from: CropPoint = { x: 0, y: 0 }, to: CropPoint = from): CropTransform {
  const nextZoom = clamp(Number.isFinite(zoom) ? zoom : crop.zoom, 1, 3)
  const ratio = nextZoom / crop.zoom
  // Keep the image point under the gesture midpoint anchored while it moves.
  return constrainCrop(image, { zoom: nextZoom,
    offsetX: to.x - (from.x - crop.offsetX) * ratio,
    offsetY: to.y - (from.y - crop.offsetY) * ratio })
}

export function gestureCrop(image: ImageSize, crop: CropTransform, before: CropPoint[], after: CropPoint[]): CropTransform {
  if (!before.length || before.length !== after.length) return crop
  if (before.length === 1) return transformCrop(image, crop, crop.zoom, before[0], after[0])
  const midpoint = (points: CropPoint[]) => ({ x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 })
  const distance = (points: CropPoint[]) => Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y)
  const previousDistance = distance(before)
  return transformCrop(image, crop, crop.zoom * (previousDistance > 0.0001 ? distance(after) / previousDistance : 1), midpoint(before), midpoint(after))
}

export function cropSourceRect(image: ImageSize, crop: CropTransform) {
  const safe = constrainCrop(image, crop)
  const side = Math.min(image.width, image.height) / safe.zoom
  return { x: (image.width - side) / 2 - safe.offsetX * side,
    y: (image.height - side) / 2 - safe.offsetY * side, width: side, height: side }
}

function crc32(bytes: Uint8Array) {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1))
  }
  return (crc ^ 0xffffffff) >>> 0
}

// A valid PNG text chunk keeps even flat-color images in the requested 30–80 KiB
// Data URL envelope. It adds no pixels and preserves the transparent circle.
export function fitAvatarPngEnvelope(url: string): string {
  if (!url.startsWith('data:image/png;base64,') || url.length > MAX_AVATAR_URL_SIZE) throw new Error('图片处理失败，请重试')
  if (url.length >= MIN_AVATAR_URL_SIZE) return url
  const prefix = 'data:image/png;base64,'
  const bytes = Uint8Array.from(atob(url.slice(prefix.length)), char => char.charCodeAt(0))
  const targetBytes = Math.ceil((MIN_AVATAR_URL_SIZE - prefix.length) / 4) * 3
  const textSize = Math.max(8, targetBytes - bytes.length - 12)
  const chunk = new Uint8Array(textSize + 12), view = new DataView(chunk.buffer)
  view.setUint32(0, textSize)
  chunk.set([116, 69, 88, 116], 4) // tEXt
  chunk.fill(32, 8, chunk.length - 4)
  chunk.set([67, 111, 109, 109, 101, 110, 116, 0], 8) // Comment\0
  view.setUint32(chunk.length - 4, crc32(chunk.subarray(4, chunk.length - 4)))
  const output = new Uint8Array(bytes.length + chunk.length)
  output.set(bytes.subarray(0, bytes.length - 12))
  output.set(chunk, bytes.length - 12)
  output.set(bytes.subarray(bytes.length - 12), output.length - 12) // IEND
  return prefix + btoa(Array.from(output, byte => String.fromCharCode(byte)).join(''))
}

export function renderCroppedAvatar(image: HTMLImageElement, crop: CropTransform): string {
  const area = cropSourceRect({ width: image.naturalWidth, height: image.naturalHeight }, crop)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = AVATAR_SIZE
  const context = canvas.getContext('2d')
  if (!context) throw new Error('图片处理失败，请重试')
  context.imageSmoothingEnabled = true
  context.imageSmoothingQuality = 'high'
  context.beginPath()
  context.arc(AVATAR_SIZE / 2, AVATAR_SIZE / 2, AVATAR_SIZE / 2, 0, Math.PI * 2)
  context.clip()
  // Transparent source pixels get a neutral backing inside the circle only.
  context.fillStyle = '#fff'
  context.fillRect(0, 0, AVATAR_SIZE, AVATAR_SIZE)
  context.drawImage(image, area.x, area.y, area.width, area.height, 0, 0, AVATAR_SIZE, AVATAR_SIZE)
  let url = canvas.toDataURL('image/png')
  // PNG quality parameters are ignored by browsers. Quantize RGB only if a
  // particularly noisy image exceeds the limit; leave edge alpha untouched.
  if (url.length > MAX_AVATAR_URL_SIZE) {
    const pixels = context.getImageData(0, 0, AVATAR_SIZE, AVATAR_SIZE)
    const original = new Uint8ClampedArray(pixels.data)
    for (let step = 2; url.length > MAX_AVATAR_URL_SIZE && step <= 32; step *= 2) {
      for (let i = 0; i < pixels.data.length; i += 4) {
        for (let channel = 0; channel < 3; channel++) pixels.data[i + channel] = Math.round(original[i + channel] / step) * step
      }
      context.putImageData(pixels, 0, 0)
      url = canvas.toDataURL('image/png')
    }
  }
  return fitAvatarPngEnvelope(url)
}
