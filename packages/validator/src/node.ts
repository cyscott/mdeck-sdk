import { promises as fs } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { deflateRawSync } from 'node:zlib'
import { crc32, formatValidationReport, MD01_LIMITS as limits, MD01_SDK_VERSION, rejectedInput, sha256,
  validateArchive, validateCartridgeFiles, validateManifest, validAssetPath, ZipError, type ReleaseManifest,
  type ValidationOptions, type ValidationReport } from './index.ts'

type File = { path: string; data: Uint8Array }
const order = (a: File, b: File) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0
const ignored = new Set(['.git', 'node_modules', '.DS_Store'])
async function snapshot(dir: string) {
  if (!(await fs.lstat(dir)).isDirectory()) throw new ZipError('Expected a directory, not a file or symlink', 'E-13')
  const files: File[] = []
  let total = 0
  async function walk(prefix: string) {
    for (const entry of await fs.readdir(join(dir, prefix), { withFileTypes: true })) {
      if (ignored.has(entry.name)) continue
      const path = prefix + entry.name
      if (!validAssetPath(path) || entry.isSymbolicLink()) throw new ZipError(`Unsupported path or link: ${path}`, 'E-13')
      if (entry.isDirectory()) { await walk(path + '/'); continue }
      if (!entry.isFile()) throw new ZipError(`Not a regular file: ${path}`, 'E-13')
      if (/\.mcart$/i.test(entry.name)) continue // prior build output
      const full = join(dir, path), stat = await fs.lstat(full)
      if (!stat.isFile()) throw new ZipError(`Not a regular file: ${path}`, 'E-13')
      if (files.length >= limits.maxAssetCount) throw new ZipError('More than 256 assets', 'E-03')
      total += stat.size
      if (total > limits.maxResidentBytes) throw new ZipError('Uncompressed files exceed resident memory', 'E-02')
      files.push({ path, data: await fs.readFile(full) })
    }
  }
  await walk('')
  return files.sort(order)
}
export async function validateDirectory(dirPath: string, options: ValidationOptions = {}): Promise<ValidationReport> {
  try {
    const stat = await fs.lstat(dirPath)
    if (stat.isFile() && /\.(zip|mcart)$/i.test(dirPath)) {
      if (stat.size > limits.maxCompressedBytes) return rejectedInput('E-01', `Archive is ${stat.size} bytes`, stat.size)
      return validateArchive(await fs.readFile(dirPath), options)
    }
    if (!stat.isDirectory()) return rejectedInput('E-13', 'Expected a directory, .zip or .mcart file')
    return await validateCartridgeFiles(await snapshot(dirPath), options)
  } catch (err) {
    if (err instanceof ZipError) return rejectedInput(err.code, err.message)
    throw err
  }
}
export async function inspectDirectory(dirPath: string) {
  const report = await validateDirectory(dirPath)
  return { ...report.metrics, report }
}

type Metadata = Partial<Omit<ReleaseManifest, 'format' | 'assets'>> & { id?: string }
async function makeManifest(files: File[], meta: Metadata = {}): Promise<ReleaseManifest> {
  function descriptor(path: string) {
    const f = files.find(file => file.path === path)
    return f ? JSON.parse(new TextDecoder().decode(f.data)) : {}
  }
  const cart = descriptor('cartridge.json'), previous = descriptor('manifest.json')
  const source = { ...previous, ...cart, ...meta }
  // An author removing opt-in must not inherit it from a prior release.
  const multiplayer = meta.multiplayer ?? (files.some(f => f.path === 'cartridge.json') ? cart : previous).multiplayer
  const gameId = meta.gameId ?? meta.id ?? cart.id ?? source.gameId
  const version = source.version ?? '1.0.0'
  const range = typeof source.sdk === 'object' ? source.sdk : { min: source.sdk ?? source.sdkRequired ?? source.sdkVersion ?? MD01_SDK_VERSION, maxExclusive: '0.3.0' }
  const assets = []
  for (const file of files) {
    if (file.path !== 'manifest.json') assets.push({ path: file.path, bytes: file.data.length, sha256: await sha256(file.data) })
  }
  return {
    ...(multiplayer === undefined ? {} : { multiplayer }),
    format: 1, gameId, releaseId: source.releaseId ?? `${gameId}-${version}`, version,
    title: source.title, creator: source.creator ?? 'Independent', sdk: { min: range.min, maxExclusive: range.maxExclusive },
    entry: source.entry ?? 'index.html', assets, controls: source.controls ?? source.controlsSummary ?? [],
    artwork: source.artwork ?? source.coverArtUrl ?? source.cover, shell: source.shell ?? source.shellHex ?? '#303646', saveSchema: source.saveSchema ?? 1,
  }
}
export async function generateManifest(dirPath: string, meta: Metadata = {}) {
  const manifest = await makeManifest(await snapshot(dirPath), meta)
  // Do not write an incomplete release descriptor when required metadata or
  // the files it references are missing. Existing digests may be stale here:
  // the explicit manifest command, unlike pack, is allowed to refresh them.
  const inventory = new Map(manifest.assets.map(asset => [asset.path, asset]))
  const { issues } = validateManifest('manifest.json', Buffer.from(serialize(manifest)), inventory)
  if (issues.length) throw Error(issues.map(i => `${i.code} ${i.message}: ${i.fix}`).join('\n'))
  return manifest
}
const serialize = (m: ReleaseManifest) => JSON.stringify(m, null, 2) + '\n'
// Rename a fresh file rather than following or truncating an existing symlink.
async function replaceFile(path: string, data: string | Uint8Array) {
  const temp = join(dirname(path), `.${basename(path)}.${crypto.randomUUID()}`)
  await fs.writeFile(temp, data, { flag: 'wx' })
  try { await fs.rename(temp, path) } finally { await fs.rm(temp, { force: true }) }
}
export async function writeManifest(dir: string, manifest: ReleaseManifest) {
  await replaceFile(join(dir, 'manifest.json'), serialize(manifest))
}

// No timestamps, extras, platform flags or filesystem enumeration order leak
// into the archive. The minimum DOS date is 1980-01-01, time 00:00:00.
function zip(files: File[]) {
  const locals: Buffer[] = [], entries: Buffer[] = []
  let offset = 0, centralBytes = 0
  for (const { path, data } of files) {
    const name = Buffer.from(path), deflated = deflateRawSync(data, { level: 9 })
    const payload = deflated.length < data.length ? deflated : Buffer.from(data)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x800, 6)
    local.writeUInt16LE(payload === deflated ? 8 : 0, 8); local.writeUInt16LE(33, 12)
    local.writeUInt32LE(crc32(data), 14); local.writeUInt32LE(payload.length, 18)
    local.writeUInt32LE(data.length, 22); local.writeUInt16LE(name.length, 26)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50); central.writeUInt16LE(20, 4)
    local.copy(central, 6, 4); central.writeUInt32LE(offset, 42)
    locals.push(local, name, payload)
    entries.push(central, name)
    offset += local.length + name.length + payload.length
    centralBytes += central.length + name.length
  }
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(centralBytes, 12); end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, ...entries, end])
}
export class ValidationError extends Error {
  report: ValidationReport
  constructor(report: ValidationReport) { super(formatValidationReport(report)); this.report = report }
}
async function prepareRelease(dirPath: string) {
  // Validate and package the same in-memory snapshot. Never re-hash a stale
  // manifest into apparent validity or leave a rejected archive on disk.
  let files
  try { files = await snapshot(dirPath) } catch (e) {
    if (e instanceof ZipError) throw new ValidationError(rejectedInput(e.code, e.message))
    throw e
  }
  const before = await validateCartridgeFiles(files)
  if (!before.passed) throw new ValidationError(before)
  const manifest = await makeManifest(files)
  const payload = files.filter(f => f.path !== 'manifest.json')
  payload.push({ path: 'manifest.json', data: Buffer.from(serialize(manifest)) })
  const archive = zip(payload.sort(order))
  const report = await validateArchive(archive)
  if (!report.passed) throw new ValidationError(report)
  return { archive, manifest, report }
}
export async function preflightPublish(project: string) {
  let report
  try {
    report = (await fs.lstat(project)).isFile() ? await validateDirectory(project) : (await prepareRelease(project)).report
  } catch (e) {
    if (!(e instanceof ValidationError)) throw e
    report = e.report
  }
  return { ...report, publisher: 'https://mdeck.games', readyForSubmission: report.passed,
    review: 'Local preflight only. Rights, runtime QA and live policy review still required.' }
}
export async function packMcart(dirPath: string, outPath: string) {
  if (!/\.mcart$/i.test(outPath)) throw Error('Output must end in .mcart')
  const { archive, manifest, report } = await prepareRelease(dirPath)
  await fs.mkdir(dirname(outPath), { recursive: true })
  await replaceFile(outPath, archive)
  return { outPath: resolve(outPath), bytes: archive.length, sha256: await sha256(archive), manifest, report }
}
