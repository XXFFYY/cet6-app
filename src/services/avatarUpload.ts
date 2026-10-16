const ALLOWED_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp'])
const MAX_FILE_SIZE = 10 * 1024 * 1024

export async function prepareAvatar(file: File): Promise<string> {
  if (!ALLOWED_TYPES.has(file.type)) throw new Error('请选择 PNG、JPEG 或 WebP 图片')
  if (file.size > MAX_FILE_SIZE) throw new Error('请选择小于 10 MB 的图片')
  const source = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = reader.onabort = () => reject(new Error('图片读取失败，请重新选择'))
    reader.readAsDataURL(file)
  })
  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('无法打开这张图片，请选择其他图片'))
    image.src = source
  })
  const side = Math.min(image.naturalWidth, image.naturalHeight)
  if (!side) throw new Error('无法打开这张图片，请选择其他图片')
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 160
  const context = canvas.getContext('2d')
  if (!context) throw new Error('图片处理失败，请重试')
  context.fillStyle = '#fff'
  context.fillRect(0, 0, 160, 160)
  context.drawImage(image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side, 0, 0, 160, 160)
  const avatar = canvas.toDataURL('image/jpeg', 0.85)
  if (!avatar.startsWith('data:image/jpeg;base64,') || avatar.length > 200_000) throw new Error('图片处理失败，请选择其他图片')
  return avatar
}
