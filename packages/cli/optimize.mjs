import { promises as fs } from 'node:fs'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { Logger, NodeIO } from '@gltf-transform/core'
import { EXTTextureWebP, KHRONOS_EXTENSIONS } from '@gltf-transform/extensions'
import { dedup, prune, simplify, weld } from '@gltf-transform/functions'
import { MeshoptSimplifier } from 'meshoptimizer'
import sharp from 'sharp'
import {
  isGlb,
  MD01_LIMITS as limits,
  mipmappedBytes,
  parseGlb,
  readImageHeader,
  validAssetPath,
} from '#validator'
import { validateDirectory } from '#validator/node'

export const OPTIMIZE_PROFILES = {
  stage: { maxTexturePx: 512, maxTriangles: 20_000, maxTotalTriangles: 90_000 },
  hero: { maxTexturePx: 512, maxTriangles: 12_000, maxTotalTriangles: 90_000 },
  prop: { maxTexturePx: 256, maxTriangles: 3_500, maxTotalTriangles: 90_000 },
}

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp'])
const IGNORED = new Set(['.git', 'node_modules', '.DS_Store'])
const SIMPLIFY_ERRORS = [0.01, 0.05, 0.2, 0.6, 1.0]

const SILENT_LOGGER = new Logger(Logger.Verbosity.SILENT)
const GLB_EXTENSIONS = [
  ...KHRONOS_EXTENSIONS.filter((ext) => ext.EXTENSION_NAME !== 'KHR_draco_mesh_compression'),
  EXTTextureWebP,
]

let simplifierReady
async function ensureSimplifier() {
  if (!simplifierReady) simplifierReady = MeshoptSimplifier.ready
  await simplifierReady
}

function clampInt(value, min, max, name) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw Error(`Invalid ${name}: expected integer between ${min} and ${max}`)
  }
  return value
}

async function replaceFile(filePath, data) {
  await fs.mkdir(dirname(filePath), { recursive: true })
  const temp = join(dirname(filePath), `.${basename(filePath)}.${crypto.randomUUID()}`)
  await fs.writeFile(temp, data, { flag: 'wx' })
  try {
    await fs.rename(temp, filePath)
  } finally {
    await fs.rm(temp, { force: true })
  }
}

async function collectTargets(targetPath) {
  const abs = resolve(targetPath)
  const stat = await fs.lstat(abs)
  if (stat.isSymbolicLink()) throw Error(`Refusing symlink target: ${targetPath}`)
  if (stat.isFile()) {
    const ext = extname(abs).toLowerCase()
    if (ext !== '.glb' && !IMAGE_EXTS.has(ext)) {
      throw Error(`Unsupported asset type "${ext || 'none'}": expected .glb, .png, .jpg, .jpeg or .webp`)
    }
    return { isDir: false, root: dirname(abs), entries: [{ relPath: basename(abs), absPath: abs, kind: ext === '.glb' ? 'glb' : 'image' }] }
  }
  if (!stat.isDirectory()) throw Error(`Expected a directory or asset file: ${targetPath}`)

  const entries = []
  async function walk(prefix) {
    const dirEntries = await fs.readdir(join(abs, prefix), { withFileTypes: true })
    dirEntries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    for (const entry of dirEntries) {
      if (IGNORED.has(entry.name) || entry.isSymbolicLink()) continue
      const rel = prefix + entry.name
      if (!validAssetPath(rel)) continue
      if (entry.isDirectory()) {
        await walk(rel + '/')
        continue
      }
      if (!entry.isFile()) continue
      const ext = extname(entry.name).toLowerCase()
      if (ext === '.glb') entries.push({ relPath: rel, absPath: join(abs, rel), kind: 'glb' })
      else if (IMAGE_EXTS.has(ext)) entries.push({ relPath: rel, absPath: join(abs, rel), kind: 'image' })
    }
  }
  await walk('')
  return { isDir: true, root: abs, entries }
}

function docTriangles(doc) {
  let triangles = 0
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const mode = prim.getMode()
      if (![4, 5, 6].includes(mode)) continue
      const accessor = prim.getIndices() ?? prim.getAttribute('POSITION')
      const count = accessor?.getCount() ?? 0
      triangles += mode === 4 ? Math.floor(count / 3) : Math.max(count - 2, 0)
    }
  }
  return triangles
}

function isDataTexture(doc, texture) {
  for (const mat of doc.getRoot().listMaterials()) {
    if (
      mat.getNormalTexture() === texture ||
      mat.getMetallicRoughnessTexture() === texture ||
      mat.getOcclusionTexture() === texture
    ) {
      return true
    }
  }
  return false
}

async function encodeImageBuffer(bytes, targetFormat, maxTexturePx, quality) {
  const image = sharp(bytes, { failOn: 'error' })
  const meta = await image.metadata()
  const width = meta.width ?? 0
  const height = meta.height ?? 0
  if (!width || !height) throw Error('Unreadable image dimensions')

  const needsResize = width > maxTexturePx || height > maxTexturePx
  const pipeline = sharp(bytes, { failOn: 'error' }).rotate()
  if (needsResize) {
    pipeline.resize({ width: maxTexturePx, height: maxTexturePx, fit: 'inside', withoutEnlargement: true })
  }

  let outMime = 'image/png'
  if (targetFormat === 'jpeg') {
    pipeline.jpeg({ quality, mozjpeg: true })
    outMime = 'image/jpeg'
  } else if (targetFormat === 'webp') {
    pipeline.webp({ quality })
    outMime = 'image/webp'
  } else {
    pipeline.png({ compressionLevel: 9 })
    outMime = 'image/png'
  }

  const { data, info } = await pipeline.toBuffer({ resolveWithObject: true })
  return {
    data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
    widthBefore: width,
    heightBefore: height,
    widthAfter: info.width,
    heightAfter: info.height,
    resized: needsResize,
    mimeType: outMime,
  }
}

async function optimizeLooseImage(bytes, relPath, { maxTexturePx, quality, recompress, dryRun }) {
  const header = readImageHeader(bytes)
  if (!header) throw Error('Unreadable image header')
  const maxEdgeBefore = Math.max(header.width, header.height)
  const vramBefore = mipmappedBytes(header.width, header.height)
  const oversizedBytes = bytes.length > limits.maxSingleAssetBytes
  const needsWork = maxEdgeBefore > maxTexturePx || oversizedBytes || recompress

  if (!needsWork) {
    return {
      changed: false,
      bytesOut: bytes,
      bytesBefore: bytes.length,
      bytesAfter: bytes.length,
      maxEdgeBefore,
      maxEdgeAfter: maxEdgeBefore,
      vramBefore,
      vramAfter: vramBefore,
      actions: [],
    }
  }

  if (dryRun) {
    const scale = maxEdgeBefore > maxTexturePx ? maxTexturePx / maxEdgeBefore : 1
    const estW = Math.max(1, Math.round(header.width * scale))
    const estH = Math.max(1, Math.round(header.height * scale))
    const actions = []
    if (maxEdgeBefore > maxTexturePx) actions.push(`would resize ${header.width}x${header.height} -> ${estW}x${estH}`)
    if (oversizedBytes) actions.push(`would recompress (> ${limits.maxSingleAssetBytes} B)`)
    if (recompress && !actions.length) actions.push('would recompress')
    return {
      changed: true,
      bytesOut: bytes,
      bytesBefore: bytes.length,
      bytesAfter: bytes.length,
      maxEdgeBefore,
      maxEdgeAfter: Math.max(estW, estH),
      vramBefore,
      vramAfter: mipmappedBytes(estW, estH),
      actions,
    }
  }

  const ext = extname(relPath).toLowerCase()
  const format = ext === '.jpg' || ext === '.jpeg' ? 'jpeg' : ext === '.webp' ? 'webp' : 'png'
  const out = await encodeImageBuffer(bytes, format, maxTexturePx, quality)
  const actions = []
  if (out.resized) actions.push(`resized ${out.widthBefore}x${out.heightBefore} -> ${out.widthAfter}x${out.heightAfter}`)
  else actions.push(`recompressed ${format}`)

  return {
    changed: true,
    bytesOut: out.data,
    bytesBefore: bytes.length,
    bytesAfter: out.data.length,
    maxEdgeBefore,
    maxEdgeAfter: Math.max(out.widthAfter, out.heightAfter),
    vramBefore,
    vramAfter: mipmappedBytes(out.widthAfter, out.heightAfter),
    actions,
  }
}

async function optimizeGlbFile(bytes, { maxTexturePx, targetTris, quality, recompress, dryRun }) {
  if (!isGlb(bytes)) throw Error('Not a valid binary GLB 2.0 file')
  const parsed = parseGlb(bytes)
  const trianglesBefore = parsed.triangles
  const maxEdgeBefore = parsed.images.reduce((m, img) => Math.max(m, img.width, img.height), 0)
  const vramBefore = parsed.images.reduce((sum, img) => sum + mipmappedBytes(img.width, img.height), 0)
  const oversizedTextures = parsed.images.filter((img) => Math.max(img.width, img.height) > maxTexturePx)
  const needsDecimation = trianglesBefore > targetTris
  const needsTextureResize = oversizedTextures.length > 0
  const oversizedBytes = bytes.length > limits.maxSingleAssetBytes
  const needsWork = needsDecimation || needsTextureResize || oversizedBytes || recompress

  if (!needsWork) {
    return {
      changed: false,
      bytesOut: bytes,
      bytesBefore: bytes.length,
      bytesAfter: bytes.length,
      trianglesBefore,
      trianglesAfter: trianglesBefore,
      texturesResized: 0,
      maxEdgeBefore,
      maxEdgeAfter: maxEdgeBefore,
      vramBefore,
      vramAfter: vramBefore,
      actions: [],
    }
  }

  if (dryRun) {
    const actions = []
    if (needsDecimation) actions.push(`would decimate ${trianglesBefore} -> <=${targetTris} tris`)
    if (needsTextureResize) actions.push(`would resize ${oversizedTextures.length} embedded texture(s) to <=${maxTexturePx}px`)
    if (oversizedBytes && !actions.length) actions.push(`would re-pack (> ${limits.maxSingleAssetBytes} B)`)
    const estVram = parsed.images.reduce((sum, img) => {
      const edge = Math.max(img.width, img.height)
      const scale = edge > maxTexturePx ? maxTexturePx / edge : 1
      return sum + mipmappedBytes(Math.max(1, Math.round(img.width * scale)), Math.max(1, Math.round(img.height * scale)))
    }, 0)
    return {
      changed: true,
      bytesOut: bytes,
      bytesBefore: bytes.length,
      bytesAfter: bytes.length,
      trianglesBefore,
      trianglesAfter: Math.min(trianglesBefore, targetTris),
      texturesResized: oversizedTextures.length,
      maxEdgeBefore,
      maxEdgeAfter: Math.min(maxEdgeBefore, maxTexturePx),
      vramBefore,
      vramAfter: estVram,
      actions,
    }
  }

  const io = new NodeIO().registerExtensions(GLB_EXTENSIONS).setLogger(SILENT_LOGGER)
  let doc = (await io.readBinary(bytes)).setLogger(SILENT_LOGGER)
  const actions = []

  // First weld & dedup cleanly so meshoptimizer can collapse edges across shared vertices.
  await doc.transform(dedup(), weld())

  let currentTris = docTriangles(doc)
  if (currentTris > targetTris) {
    await ensureSimplifier()
    const baseBytes = await io.writeBinary(doc)
    const ratio = Math.max(0.001, Math.min(0.99, targetTris / currentTris))
    let bestDoc = doc
    let bestTris = currentTris

    for (const error of SIMPLIFY_ERRORS) {
      const candidate = (await io.readBinary(baseBytes)).setLogger(SILENT_LOGGER)
      await candidate.transform(
        simplify({ simplifier: MeshoptSimplifier, ratio, error, lockBorder: false }),
      )
      const candidateTris = docTriangles(candidate)
      if (candidateTris < bestTris) {
        bestDoc = candidate
        bestTris = candidateTris
      }
      if (candidateTris <= Math.ceil(targetTris * 1.05)) break
    }
    doc = bestDoc
    currentTris = bestTris
    actions.push(`decimated ${trianglesBefore} -> ${currentTris} tris`)
  }

  let texturesResized = 0
  for (const texture of doc.getRoot().listTextures()) {
    const raw = texture.getImage()
    if (!raw || !raw.byteLength) continue
    const header = readImageHeader(raw)
    if (!header) continue
    const edge = Math.max(header.width, header.height)
    const bloated = raw.byteLength > 512 * 1024
    if (edge <= maxTexturePx && !recompress && !bloated && !oversizedBytes) continue

    const meta = await sharp(raw, { failOn: 'error' }).metadata()
    const dataMap = isDataTexture(doc, texture)
    // Keep core glTF 2.0 formats (PNG / JPEG) with zero extra extensions required.
    const useJpeg = !dataMap && !meta.hasAlpha && (header.format === 'jpeg' || raw.byteLength > 256 * 1024 || edge > maxTexturePx)
    const out = await encodeImageBuffer(raw, useJpeg ? 'jpeg' : 'png', maxTexturePx, quality)
    if (out.resized || out.data.byteLength < raw.byteLength || header.format === 'webp') {
      texture.setImage(out.data)
      texture.setMimeType(out.mimeType)
      if (out.resized) texturesResized++
    }
  }
  if (texturesResized) actions.push(`resized ${texturesResized} embedded texture(s) to <=${maxTexturePx}px`)

  // Drop EXT_texture_webp once all embedded textures are core PNG/JPEG.
  if (!doc.getRoot().listTextures().some((t) => t.getMimeType() === 'image/webp')) {
    for (const ext of doc.getRoot().listExtensionsUsed()) {
      if (ext.extensionName === 'EXT_texture_webp') ext.dispose()
    }
  }
  await doc.transform(prune(), dedup())
  const outBytes = await io.writeBinary(doc)
  const after = parseGlb(outBytes)
  const maxEdgeAfter = after.images.reduce((m, img) => Math.max(m, img.width, img.height), 0)
  const vramAfter = after.images.reduce((sum, img) => sum + mipmappedBytes(img.width, img.height), 0)
  if (!actions.length) actions.push('re-packed GLB')

  return {
    changed: true,
    bytesOut: outBytes,
    bytesBefore: bytes.length,
    bytesAfter: outBytes.length,
    trianglesBefore,
    trianglesAfter: after.triangles,
    texturesResized,
    maxEdgeBefore,
    maxEdgeAfter,
    vramBefore,
    vramAfter,
    actions,
  }
}

export async function optimizeAssets(targetPath, options = {}) {
  const profileName = options.profile ?? 'stage'
  if (!Object.hasOwn(OPTIMIZE_PROFILES, profileName)) {
    throw Error(`Unknown profile "${profileName}": expected ${Object.keys(OPTIMIZE_PROFILES).join(', ')}`)
  }
  const preset = OPTIMIZE_PROFILES[profileName]
  const maxTexturePx = clampInt(options.maxTexturePx ?? preset.maxTexturePx, 64, limits.maxTextureEdge, 'maxTexturePx')
  const maxTriangles = clampInt(options.maxTriangles ?? preset.maxTriangles, 100, limits.hardTrianglesCeiling, 'maxTriangles')
  const maxTotalTriangles = clampInt(
    options.maxTotalTriangles ?? preset.maxTotalTriangles,
    100,
    limits.hardTrianglesCeiling,
    'maxTotalTriangles',
  )
  const quality = clampInt(options.quality ?? 85, 40, 100, 'quality')
  const dryRun = Boolean(options.dryRun)
  const recompress = Boolean(options.recompress)
  const outPath = options.out ? resolve(options.out) : undefined

  const { isDir, root, entries } = await collectTargets(targetPath)

  // Pre-scan GLB triangle counts so directory-level maxTotalTriangles stays below E-14.
  const preBytes = new Map()
  const glbBudgets = new Map()
  let projectedGlbTris = 0
  for (const entry of entries) {
    const data = new Uint8Array(await fs.readFile(entry.absPath))
    preBytes.set(entry.relPath, data)
    if (entry.kind === 'glb' && isGlb(data)) {
      try {
        const info = parseGlb(data)
        const capped = Math.min(info.triangles, maxTriangles)
        glbBudgets.set(entry.relPath, capped)
        projectedGlbTris += capped
      } catch {
        // Error will be reported during the per-file optimization loop.
      }
    }
  }
  if (projectedGlbTris > maxTotalTriangles) {
    const scale = maxTotalTriangles / projectedGlbTris
    for (const [rel, cap] of glbBudgets) {
      glbBudgets.set(rel, Math.max(100, Math.floor(cap * scale)))
    }
  }

  const files = []
  let optimizedFiles = 0
  let unchangedFiles = 0
  let failedFiles = 0
  let bytesBefore = 0
  let bytesAfter = 0
  let trianglesBefore = 0
  let trianglesAfter = 0
  let maxTextureEdgeBefore = 0
  let maxTextureEdgeAfter = 0
  let vramBytesBefore = 0
  let vramBytesAfter = 0

  for (const entry of entries) {
    const data = preBytes.get(entry.relPath)
    try {
      const result =
        entry.kind === 'glb'
          ? await optimizeGlbFile(data, {
              maxTexturePx,
              targetTris: Math.min(maxTriangles, glbBudgets.get(entry.relPath) ?? maxTriangles),
              quality,
              recompress,
              dryRun,
            })
          : await optimizeLooseImage(data, entry.relPath, { maxTexturePx, quality, recompress, dryRun })

      bytesBefore += result.bytesBefore
      bytesAfter += result.bytesAfter
      maxTextureEdgeBefore = Math.max(maxTextureEdgeBefore, result.maxEdgeBefore)
      maxTextureEdgeAfter = Math.max(maxTextureEdgeAfter, result.maxEdgeAfter)
      vramBytesBefore += result.vramBefore
      vramBytesAfter += result.vramAfter
      if (entry.kind === 'glb') {
        trianglesBefore += result.trianglesBefore
        trianglesAfter += result.trianglesAfter
      }

      const dest = outPath ? (isDir ? join(outPath, entry.relPath) : outPath) : entry.absPath
      if (!dryRun && (result.changed || outPath)) {
        await replaceFile(dest, result.bytesOut)
      }

      if (result.changed) optimizedFiles++
      else unchangedFiles++

      files.push({
        path: entry.relPath,
        kind: entry.kind,
        status: result.changed ? (dryRun ? 'would-optimize' : 'optimized') : 'unchanged',
        bytesBefore: result.bytesBefore,
        bytesAfter: result.bytesAfter,
        ...(entry.kind === 'glb'
          ? {
              trianglesBefore: result.trianglesBefore,
              trianglesAfter: result.trianglesAfter,
              texturesResized: result.texturesResized,
            }
          : {}),
        maxEdgeBefore: result.maxEdgeBefore,
        maxEdgeAfter: result.maxEdgeAfter,
        actions: result.actions,
      })
    } catch (err) {
      failedFiles++
      bytesBefore += data.length
      bytesAfter += data.length
      files.push({
        path: entry.relPath,
        kind: entry.kind,
        status: 'error',
        bytesBefore: data.length,
        bytesAfter: data.length,
        error: err.message,
        actions: [],
      })
    }
  }

  let manifestStale = false
  let validation
  if (isDir) {
    const checkDir = !dryRun && outPath ? outPath : root
    const hasManifest = await fs
      .lstat(join(root, 'manifest.json'))
      .then((s) => s.isFile())
      .catch(() => false)
    const hasCartridge = await fs
      .lstat(join(checkDir, 'cartridge.json'))
      .then((s) => s.isFile())
      .catch(() => false)
    manifestStale = !dryRun && !outPath && optimizedFiles > 0 && hasManifest
    if (!dryRun && (hasCartridge || hasManifest)) {
      const report = await validateDirectory(checkDir)
      validation = {
        status: report.status,
        passed: report.passed,
        errorCount: report.errors.length,
        warningCount: report.warnings.length,
        errors: report.errors,
      }
    }
  }

  return {
    target: resolve(targetPath),
    ...(outPath ? { out: outPath } : {}),
    dryRun,
    profile: profileName,
    settings: { maxTexturePx, maxTriangles, maxTotalTriangles, quality },
    summary: {
      scannedFiles: entries.length,
      optimizedFiles,
      unchangedFiles,
      failedFiles,
      bytesBefore,
      bytesAfter,
      bytesSaved: bytesBefore - bytesAfter,
      trianglesBefore,
      trianglesAfter,
      maxTextureEdgeBefore,
      maxTextureEdgeAfter,
      vramBytesBefore,
      vramBytesAfter,
    },
    files,
    manifestStale,
    ...(validation ? { validation } : {}),
  }
}

export function formatOptimizeReport(report) {
  const s = report.summary
  const kb = (n) => `${(n / 1024).toFixed(1)} KiB`
  const lines = [
    `MD-01 ASSET OPTIMIZE (${report.profile}${report.dryRun ? ' · DRY RUN' : ''})`,
    `Target: ${report.target}${report.out ? ` -> ${report.out}` : ''}`,
    `Budget: maxTexturePx=${report.settings.maxTexturePx}, maxTriangles=${report.settings.maxTriangles}, maxTotalTriangles=${report.settings.maxTotalTriangles}`,
    `Files:  ${s.scannedFiles} scanned · ${s.optimizedFiles} ${report.dryRun ? 'would optimize' : 'optimized'} · ${s.unchangedFiles} unchanged${s.failedFiles ? ` · ${s.failedFiles} error(s)` : ''}`,
    `Size:   ${kb(s.bytesBefore)} -> ${kb(s.bytesAfter)} (saved ${kb(s.bytesSaved)})`,
  ]
  if (s.trianglesBefore || s.trianglesAfter) {
    lines.push(`Tris:   ${s.trianglesBefore.toLocaleString('en-US')} -> ${s.trianglesAfter.toLocaleString('en-US')}`)
  }
  if (s.maxTextureEdgeBefore) {
    lines.push(`Edge:   ${s.maxTextureEdgeBefore}px -> ${s.maxTextureEdgeAfter}px`)
  }
  for (const f of report.files) {
    if (f.status === 'unchanged') continue
    const detail = f.error ? `ERROR: ${f.error}` : f.actions.join('; ')
    lines.push(`  [${f.status.toUpperCase()}] ${f.path} (${kb(f.bytesBefore)} -> ${kb(f.bytesAfter)}) ${detail}`)
  }
  if (report.manifestStale) {
    lines.push('NOTE: manifest.json digests are now stale. Run `mdeck manifest --write` or `mdeck pack` to refresh.')
  }
  if (report.validation) {
    lines.push(`Validation: ${report.validation.status} (${report.validation.errorCount} errors, ${report.validation.warningCount} warnings)`)
  }
  return lines.join('\n')
}
