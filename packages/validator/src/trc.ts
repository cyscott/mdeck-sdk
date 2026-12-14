import { checkBudget, issue, MD01_LIMITS as limits, MD01_SDK_VERSION, type ErrorCode, type ValidationIssue } from './limits.ts'
import { isGlb, mipmappedBytes, parseGlb, readImageHeader, rgbaBytes, type ImageHeader } from './image-headers.ts'
import { pathError, sha256, validAssetPath, validateManifest, type AssetDigest } from './manifest.ts'
import { scanSandbox } from './sandbox-scan.ts'
import { readZip, ZipError } from './zip-read.ts'

type Content = Uint8Array | ArrayBuffer | string
export type VirtualCartridgeFile = { path: string } & ({ data: Content } | { bytes: Content } | { content: Content })
export interface ValidationOptions {
  compressedBytes?: number
  saveBytes?: number
  saveData?: string
  blockedHashes?: readonly string[]
}
export interface TextureAudit extends ImageHeader {
  path: string
  rgbaBytes: number
  mipmappedBytes: number
  vramBytes: number
}
export interface FileAudit extends AssetDigest { textures: TextureAudit[]; glbTriangles: number }
export interface ValidationReport {
  passed: boolean
  status: 'PASS' | 'REJECTED'
  errors: ValidationIssue[]
  warnings: ValidationIssue[]
  metrics: {
    compressedBytes: number; compressedEstimated: boolean; uncompressedBytes: number
    textureVramBytes: number; residentEstimateBytes: number; assetCount: number
    maxTextureWidth: number; maxTextureHeight: number; glbTriangles: number; saveBytes: number
    textures: TextureAudit[]; largestFiles: FileAudit[]; files: FileAudit[]
  }
  trcChecklist: { trcId: string; name: string; status: 'PASS' | 'FAIL' | 'WARN'; detail: string }[]
}
const rules: [string, string, ErrorCode[]][] = [
  ['004', 'GLB triangles (static total)', []], ['005', 'Compressed MCart', ['E-01']],
  ['006', 'Resident memory', ['E-02']], ['007', 'Asset count', ['E-03']], ['008', 'Texture edges', ['E-04']],
  ['009', 'Single asset', ['E-06']], ['018', 'MCard save', ['E-05']], ['019', 'Network isolation', ['E-07']],
  ['020', 'Host DOM isolation', ['E-08']], ['021', 'Manifest, SDK and entry/art', ['E-09', 'E-10', 'E-11']],
  ['022', 'Canonical paths', ['E-13']], ['023', 'Release integrity', ['E-12']], ['024', 'Local policy and digest block list', ['E-14']],
]
function result(metrics: ValidationReport['metrics'], issues: ValidationIssue[], aborted = false): ValidationReport {
  const errors = issues.filter(i => i.severity === 'error'), warnings = issues.filter(i => i.severity === 'warning')
  return {
    metrics, errors, warnings, passed: !errors.length, status: errors.length ? 'REJECTED' : 'PASS',
    trcChecklist: rules.map(([id, name, codes]) => {
      const relevant = issues.filter(i => id === '004' ? i.pattern === 'triangles' : codes.includes(i.code))
      const failure = relevant.find(i => i.severity === 'error')
      const detail = (failure ?? relevant[0])?.message
      return { trcId: `TRC-${id}`, name, status: failure ? 'FAIL' : relevant.length || aborted ? 'WARN' : 'PASS',
        detail: detail ?? (aborted ? 'Not evaluated' : id === '004' ? `${metrics.glbTriangles} triangles` : 'No static violation found') }
    }),
  }
}
function emptyMetrics(): ValidationReport['metrics'] {
  return { compressedBytes: 0, compressedEstimated: true, uncompressedBytes: 0, textureVramBytes: 0,
    residentEstimateBytes: 0, assetCount: 0, maxTextureWidth: 0, maxTextureHeight: 0, glbTriangles: 0,
    saveBytes: 0, textures: [], largestFiles: [], files: [] }
}
export function rejectedInput(code: ErrorCode, message: string, compressedBytes?: number) {
  const metrics = emptyMetrics()
  if (compressedBytes !== undefined) { metrics.compressedBytes = compressedBytes; metrics.compressedEstimated = false }
  return result(metrics, [issue(code, message, 'Correct the cartridge contents and rebuild the archive.')], true)
}
function byteCount(n: number) {
  if (!Number.isSafeInteger(n) || n < 0) throw RangeError('Expected a non-negative integer byte count')
  return n
}
export async function validateCartridgeFiles(files: readonly VirtualCartridgeFile[], options: ValidationOptions = {}): Promise<ValidationReport> {
  const issues: ValidationIssue[] = [], metrics = emptyMetrics()
  const encoder = new TextEncoder(), decoder = new TextDecoder('utf-8', { fatal: true })
  const names = new Set<string>(), audits = new Map<string, FileAudit>(), descriptors = new Map<string, Uint8Array>()
  const blocked = new Set(options.blockedHashes?.map(s => s.toLowerCase()))
  metrics.assetCount = files.length
  metrics.saveBytes = Math.max(byteCount(options.saveBytes ?? 0), encoder.encode(options.saveData ?? '').length)
  for (const file of files) {
    const { path } = file
    if (!validAssetPath(path) || names.has(path.toLowerCase())) issues.push(pathError(path))
    names.add(path.toLowerCase())
    const content = 'data' in file ? file.data : 'bytes' in file ? file.bytes : file.content
    const data = typeof content === 'string' ? encoder.encode(content) : content instanceof Uint8Array ? content : new Uint8Array(content)
    const audit: FileAudit = { path, bytes: data.length, sha256: await sha256(data), textures: [], glbTriangles: 0 }
    metrics.files.push(audit)
    audits.set(path, audit)
    metrics.uncompressedBytes += data.length
    if (blocked.has(audit.sha256)) issues.push(issue('E-14', 'Blocked SHA-256', 'Remove the blocked asset.', path))
    if (path === 'cartridge.json' || path === 'manifest.json') descriptors.set(path, data)
    function texture(header: ImageHeader, texturePath: string) {
      const { width, height } = header, edge = Math.max(width, height)
      const vramBytes = mipmappedBytes(width, height)
      const t = { ...header, path: texturePath, rgbaBytes: rgbaBytes(width, height), mipmappedBytes: vramBytes, vramBytes }
      audit.textures.push(t)
      metrics.textures.push(t)
      metrics.textureVramBytes += vramBytes
      metrics.maxTextureWidth = Math.max(metrics.maxTextureWidth, width)
      metrics.maxTextureHeight = Math.max(metrics.maxTextureHeight, height)
      if (edge > limits.recommendedTextureEdge) {
        const diagnostic = issue('E-04', `Texture ${width}×${height} exceeds ${edge > limits.maxTextureEdge ? '1024 px' : 'recommended 512 px'}`, 'Resize to 512 px where possible, 1024 px maximum.', texturePath)
        if (edge <= limits.maxTextureEdge) diagnostic.severity = 'warning'
        issues.push(diagnostic)
      }
    }
    try {
      const image = readImageHeader(data)
      if (isGlb(data) || /\.glb$/i.test(path)) {
        const glb = parseGlb(data)
        for (const embedded of glb.images) texture(embedded, `${path}#images[${embedded.index}]`)
        metrics.glbTriangles += audit.glbTriangles = glb.triangles
      } else if (image) texture(image, path)
      else if (/\.(png|jpe?g|gif|webp|bmp)$/i.test(path)) throw Error('Unreadable texture header')
      if (/\.(?:[cm]?[jt]sx?|html?|css|svg)$/i.test(path)) issues.push(...scanSandbox(path, decoder.decode(data)))
    } catch (e) {
      issues.push(issue('E-14', String(e), 'Use valid UTF-8 source and supported, self-contained media.', path))
    }
  }
  if (!descriptors.size) issues.push(issue('E-09', 'Missing cartridge.json or manifest.json', 'Add a development or release descriptor at the root.'))
  for (const [path, data] of descriptors) {
    const manifest = validateManifest(path, data, audits)
    issues.push(...manifest.issues)
    metrics.saveBytes = Math.max(metrics.saveBytes, manifest.saveBytes)
  }
  if (descriptors.size === 2) {
    try {
      const cart = JSON.parse(decoder.decode(descriptors.get('cartridge.json')))
      const release = JSON.parse(decoder.decode(descriptors.get('manifest.json')))
      if ((cart.multiplayer || release.multiplayer) && ((cart.id ?? cart.gameId) !== release.gameId ||
          (cart.multiplayer && (cart.multiplayer.mode !== release.multiplayer?.mode ||
            cart.multiplayer.maxPlayers !== release.multiplayer?.maxPlayers)))) {
        issues.push(issue('E-09', 'Conflicting multiplayer release metadata', 'Regenerate manifest.json from cartridge.json.'))
      }
    } catch { /* validateManifest reports malformed descriptors above */ }
  }
  metrics.largestFiles = [...metrics.files].sort((a, b) => b.bytes - a.bytes).slice(0, 10)
  metrics.compressedEstimated = options.compressedBytes === undefined
  metrics.compressedBytes = byteCount(options.compressedBytes ?? metrics.uncompressedBytes)
  metrics.residentEstimateBytes = metrics.uncompressedBytes + metrics.textureVramBytes
  const largest = metrics.largestFiles[0]
  for (const problem of checkBudget({ ...metrics, largestAssetBytes: largest?.bytes ?? 0 })) {
    if (problem.code === 'E-04') continue // already reported per image
    if (problem.code === 'E-06') {
      for (const file of metrics.files) {
        if (file.bytes > limits.maxSingleAssetBytes) issues.push({ ...problem, path: file.path,
          message: `${file.bytes} exceeds ${limits.maxSingleAssetBytes}` })
      }
    } else issues.push(problem)
  }
  if (metrics.glbTriangles > limits.targetTrianglesPerFrame) {
    const hard = metrics.glbTriangles > limits.hardTrianglesCeiling
    issues.push({ ...issue('E-14', `${metrics.glbTriangles} triangles exceed ${hard ? '150000 ceiling' : '100000 target'}`, 'Simplify geometry or split scenes.'),
      pattern: 'triangles', severity: hard ? 'error' : 'warning' })
  }
  return result(metrics, issues)
}
export async function validateArchive(input: Uint8Array | ArrayBuffer | Blob, options: ValidationOptions = {}) {
  const size = 'size' in input ? input.size : input.byteLength
  try {
    return await validateCartridgeFiles(await readZip(input), { ...options, compressedBytes: size })
  } catch (e) {
    return rejectedInput(e instanceof ZipError ? e.code : 'E-09', String(e), size)
  }
}
export function formatValidationReport(report: ValidationReport) {
  const m = report.metrics
  return [`MD-01 // SDK ${MD01_SDK_VERSION} // TRC PREFLIGHT   [${report.status}]`,
    `MCART ${m.compressedBytes}/${limits.maxCompressedBytes} B${m.compressedEstimated ? ' (raw estimate)' : ''}   FILES ${m.assetCount}/${limits.maxAssetCount}`,
    `RAM ${m.residentEstimateBytes}/${limits.maxResidentBytes} B   VRAM ${m.textureVramBytes} B   GLB ${m.glbTriangles} tris`,
    ...report.trcChecklist.map(r => `${r.trcId} [${r.status.padEnd(4)}] ${r.name} — ${r.detail}`),
    ...[...report.errors, ...report.warnings].map(i => `${i.severity.toUpperCase()} ${i.code} ${i.name} ${i.path ?? ''}${i.line ? `:${i.line}` : ''} ${i.message}\n  FIX: ${i.fix}`),
    `${report.status} // ${report.errors.length} errors, ${report.warnings.length} warnings`].join('\n')
}

// Complete one-bit striped PNGs. The large cart uses deterministic high-entropy
// bytes, not a fake size override, and allocates its payload only on demand.
export function createDemoFixtures() {
  const cover = 'iVBORw0KGgoAAAANSUhEUgAAAgAAAAIAAQAAAADcA+lXAAAAjUlEQVR4nO3MMQ0AAAwDoPqXUpUVsWsJCCA9ikAgEAgEAoFAIBAIBAKBQCAQCAQCgUAgEAgEAoFAIBAIBAKBQCAQCAQCgUAgEAgEAoFAIBAIBAKBQCAQCAQCgUAgEAgEAoFAIBAIBAKBQCAQCAQCgUAgEAgEAoFAIBAIBAKBQCAQCAQCgUAgEAgEAsHvYE/8BPyx3Vc2AAAAAElFTkSuQmCC'
  const wide = 'iVBORw0KGgoAAAANSUhEUgAAEAAAAABAAQAAAACyXo8YAAAAs0lEQVR4nO3SMQEAAAiAMPtHMaUxPNgScDBL2nwH8MsAcQaIM0CcAeIMEGeAOAPEGSDOAHEGiDNAnAHiDBBngDgDxBkgzgBxBogzQJwB4gwQZ4A4A8QZIM4AcQaIM0CcAeIMEGeAOAPEGSDOAHEGiDNAnAHiDBBngDgDxBkgzgBxBogzQJwB4gwQZ4A4A8QZIM4AcQaIM0CcAeIMEGeAOAPEGSDOAHEGiDNAnAHiDBBngLgD8lEE/C3RmdMAAAAASUVORK5CYII='
  function demo(id: string, name: string, script = 'document.querySelector("canvas").getContext("2d").fillRect(32,32,32,32)') {
    return { id, name, title: name, get files(): VirtualCartridgeFile[] {
      const files: VirtualCartridgeFile[] = [
        { path: 'cartridge.json', data: JSON.stringify({ id, title: name, entry: 'index.html', artwork: 'cover.png', sdkRequired: '0.2.0', saveSchema: 1 }) },
        { path: 'index.html', data: '<canvas width="640" height="480"></canvas><script src="main.js"></script>' },
        { path: 'main.js', data: script },
        { path: 'cover.png', data: Uint8Array.from(atob(id === 'texture' ? wide : cover), c => c.charCodeAt(0)) },
      ]
      if (id === 'oversized') {
        let seed = 123
        for (const size of [15, 14, 12]) {
          const data = new Uint8Array(size * 1024 * 1024)
          for (let i = 0; i < data.length; i++) {
            seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5
            data[i] = seed
          }
          files.push({ path: `audio/bank-${size}.bin`, data })
        }
      }
      return files
    } }
  }
  return [demo('valid', 'Valid Arcade Cart'), demo('oversized', 'Oversized 41 MB Cart'),
    demo('texture', '4096px Texture Cart'), demo('escape', 'Network/Eval Escape Cart', `fetch('https://example.org')\neval('1')`)]
}
