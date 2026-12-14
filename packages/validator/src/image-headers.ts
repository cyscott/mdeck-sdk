export type ImageFormat = 'png' | 'jpeg' | 'webp' | 'gif' | 'bmp'
export interface ImageHeader { format: ImageFormat; width: number; height: number }
export function rgbaBytes(width: number, height: number) { return width * height * 4 }
export function mipmappedBytes(width: number, height: number) { return Math.ceil(rgbaBytes(width, height) * (4 / 3)) }
const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength)
const tag = (b: Uint8Array, i: number, n = 4) => String.fromCharCode(...b.subarray(i, i + n))
function header(format: ImageFormat, width: number, height: number): ImageHeader | null {
  return width > 0 && height > 0 ? { format, width, height } : null
}

// Only read fields that fit in the supplied slice (which can be a GLB bufferView).
export function readImageHeader(b: Uint8Array): ImageHeader | null {
  const d = view(b), n = b.length
  if (n >= 24 && tag(b, 0, 8) === '\x89PNG\r\n\x1a\n' && tag(b, 12) === 'IHDR') {
    return header('png', d.getUint32(16), d.getUint32(20))
  }
  if (n >= 10 && /^GIF8[79]a$/.test(tag(b, 0, 6))) return header('gif', d.getUint16(6, true), d.getUint16(8, true))
  if (n >= 26 && tag(b, 0, 2) === 'BM' && d.getUint32(14, true) >= 40) {
    return header('bmp', d.getInt32(18, true), Math.abs(d.getInt32(22, true)))
  }
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2
    while (i < n && b[i] === 0xff) {
      while (b[i] === 0xff) i++
      const marker = b[i++]
      if (marker === 0xda || marker === 0xd9 || i + 2 > n) break
      if (marker === 1 || (marker >= 0xd0 && marker <= 0xd8)) continue
      const len = d.getUint16(i)
      if (len < 2) break
      if (marker >= 0xc0 && marker <= 0xc2 && len >= 7 && i + 7 <= n) {
        return header('jpeg', d.getUint16(i + 5), d.getUint16(i + 3))
      }
      i += len
    }
  }
  if (tag(b, 0) === 'RIFF' && tag(b, 8) === 'WEBP') {
    for (let i = 12; i + 8 <= n;) {
      const kind = tag(b, i), size = d.getUint32(i + 4, true), p = i + 8
      if (kind === 'VP8X' && p + 10 <= n) {
        const u24 = (j: number) => d.getUint16(j, true) + (b[j + 2] << 16)
        return header('webp', u24(p + 4) + 1, u24(p + 7) + 1)
      }
      if (kind === 'VP8L' && b[p] === 0x2f && p + 5 <= n) {
        const bits = d.getUint32(p + 1, true)
        return header('webp', (bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1)
      }
      if (kind === 'VP8 ' && p + 10 <= n && tag(b, p + 3, 3) === '\x9d\x01\x2a') {
        return header('webp', d.getUint16(p + 6, true) & 0x3fff, d.getUint16(p + 8, true) & 0x3fff)
      }
      i = p + size + (size & 1)
    }
  }
  return null
}
export const parseImageHeader = readImageHeader
export const isGlb = (b: Uint8Array) => b.length >= 4 && view(b).getUint32(0, true) === 0x46546c67

function integer(n: number): number {
  if (!Number.isSafeInteger(n) || n < 0) throw Error('Invalid GLB size, offset or index')
  return n
}
export function parseGlb(bytes: Uint8Array) {
  const d = view(bytes), size = bytes.length
  if (!isGlb(bytes) || size < 20 || d.getUint32(4, true) !== 2 || d.getUint32(8, true) !== size) throw Error('Invalid GLB 2.0 header')
  let bin: Uint8Array | undefined, json: Uint8Array | undefined
  for (let p = 12; p < size;) {
    if (p + 8 > size) throw Error('Truncated GLB chunk')
    const length = d.getUint32(p, true), type = tag(bytes, p + 4)
    const end = p + 8 + length
    if (end > size || length % 4) throw Error('Invalid GLB chunk length')
    if (p === 12 && type === 'JSON') json = bytes.subarray(p + 8, end)
    else if (type === 'BIN\0' && !bin) bin = bytes.subarray(p + 8, end)
    else if (!json || type === 'JSON' || type === 'BIN\0') throw Error('Invalid GLB chunk order')
    p = end
  }
  const gltf = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(json))
  if (gltf.asset?.version !== '2.0') throw Error('Expected glTF asset version 2.0')
  const images: (ImageHeader & { index: number })[] = []
  for (const [index, image] of (gltf.images ?? []).entries()) {
    let data: Uint8Array
    if (image.uri !== undefined) {
      if (!/^data:image\/(png|jpe?g|webp|gif|bmp);base64,/i.test(image.uri)) throw Error('Embed GLB images as bufferViews or base64 data URIs')
      data = Uint8Array.from(atob(image.uri.split(',')[1]), c => c.charCodeAt(0))
    } else {
      const item = gltf.bufferViews?.[integer(image.bufferView)]
      const start = integer(item?.byteOffset ?? 0), end = start + integer(item?.byteLength)
      if (!bin || (item.buffer ?? 0) !== 0 || end > bin.length) throw Error('Invalid GLB image bufferView')
      data = bin.subarray(start, end)
    }
    const info = readImageHeader(data)
    if (!info) throw Error(`Unreadable GLB image ${index}`)
    images.push({ index, ...info })
  }
  let triangles = 0
  for (const mesh of gltf.meshes ?? []) {
    for (const prim of mesh.primitives) {
      const mode = prim.mode ?? 4
      if (![4, 5, 6].includes(mode)) continue
      const idx = integer(prim.indices ?? prim.attributes?.POSITION)
      const count = integer(gltf.accessors?.[idx]?.count)
      triangles += mode === 4 ? Math.floor(count / 3) : Math.max(count - 2, 0)
    }
  }
  return { images, triangles }
}
