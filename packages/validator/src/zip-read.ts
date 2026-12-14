import { MD01_LIMITS as limits, type ErrorCode } from './limits.ts'
import { validAssetPath } from './manifest.ts'

const table = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1
  return n
})
export function crc32(bytes: Uint8Array) {
  let c = -1
  for (let i = 0; i < bytes.length; i++) c = (c >>> 8) ^ table[(c ^ bytes[i]) & 255]
  return (c ^ -1) >>> 0
}
export class ZipError extends Error {
  code: ErrorCode
  constructor(message: string, code: ErrorCode = 'E-09') { super(message); this.code = code }
}
async function inflate(raw: Uint8Array, size: number) {
  const reader = new Blob([Uint8Array.from(raw)]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader()
  const data = new Uint8Array(size)
  let offset = 0
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    if (offset + value.length > size) {
      await reader.cancel()
      throw new ZipError('Deflate stream exceeds declared length', 'E-12')
    }
    data.set(value, offset)
    offset += value.length
  }
  if (offset !== size) throw new ZipError('Short deflate stream', 'E-12')
  return data
}

// ZIP32 only. Use central sizes (including for data descriptors), cross-check
// local headers, bound expansion while streaming and never extract to disk.
export async function readZip(input: Uint8Array | ArrayBuffer | Blob) {
  const archiveSize = 'size' in input ? input.size : input.byteLength
  if (archiveSize > limits.maxCompressedBytes) throw new ZipError(`Archive is ${archiveSize} bytes`, 'E-01')
  const b = input instanceof Uint8Array ? input : new Uint8Array(input instanceof ArrayBuffer ? input : await input.arrayBuffer())
  const d = new DataView(b.buffer, b.byteOffset, b.length)
  const u16 = (i: number) => d.getUint16(i, true), u32 = (i: number) => d.getUint32(i, true)
  const decode = (i: number, n: number) => new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(b.subarray(i, i + n))
  let end = b.length - 22
  while (end >= 0 && end >= b.length - 65557 && (u32(end) !== 0x06054b50 || end + 22 + u16(end + 20) !== b.length)) end--
  if (end < 0 || end < b.length - 65557 || u32(end + 4) || u16(end + 8) !== u16(end + 10)) throw new ZipError('Invalid or split ZIP directory')
  const count = u16(end + 10), central = u32(end + 16)
  if (central + u32(end + 12) !== end) throw new ZipError('Invalid ZIP directory size')
  let offset = central, total = 0
  const files: { path: string; data: Uint8Array }[] = []
  const names = new Set<string>()
  for (let i = 0; i < count; i++) {
    const c = offset
    if (c + 46 > end || u32(c) !== 0x02014b50) throw new ZipError('Invalid central entry')
    const flags = u16(c + 8), method = u16(c + 10), crc = u32(c + 16)
    const length = u32(c + 20), size = u32(c + 24), nameLength = u16(c + 28), local = u32(c + 42)
    offset += 46 + nameLength + u16(c + 30) + u16(c + 32)
    if (offset > end || u16(c + 34) || (flags & ~0x80e) || (method !== 0 && method !== 8)) throw new ZipError('Only unencrypted stored or deflate ZIP entries are supported')
    const path = decode(c + 46, nameLength), directory = path.endsWith('/')
    if (!validAssetPath(directory ? path.slice(0, -1) : path) || names.has(path) || (u32(c + 38) >>> 28) === 10) throw new ZipError(`Unsafe or duplicate ZIP entry: ${path}`, 'E-13')
    names.add(path)
    if (local + 30 > central || u32(local) !== 0x04034b50 || u16(local + 6) !== flags || u16(local + 8) !== method ||
        u16(local + 26) !== nameLength || decode(local + 30, nameLength) !== path ||
        (!(flags & 8) && (u32(local + 14) !== crc || u32(local + 18) !== length || u32(local + 22) !== size))) throw new ZipError(`Inconsistent local header: ${path}`, 'E-12')
    const start = local + 30 + nameLength + u16(local + 28)
    if (start + length > central || (!method && size !== length)) throw new ZipError(`Invalid ZIP bounds: ${path}`)
    if (directory && size === 0) continue
    if (files.length >= limits.maxAssetCount) throw new ZipError('Too many ZIP assets', 'E-03')
    if (size > limits.maxSingleAssetBytes) throw new ZipError(`Oversized ZIP entry: ${path}`, 'E-06')
    total += size
    if (total > limits.maxResidentBytes) throw new ZipError('ZIP expansion exceeds RAM', 'E-02')
    const raw = b.subarray(start, start + length)
    const data = method === 0 ? raw : await inflate(raw, size)
    if (crc32(data) !== crc) throw new ZipError(`CRC mismatch: ${path}`, 'E-12')
    files.push({ path, data })
  }
  if (offset !== end) throw new ZipError('ZIP file count mismatch')
  return files
}
export const readZipFiles = readZip
