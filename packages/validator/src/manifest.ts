import { issue, MD01_LIMITS, MD01_SDK_VERSION, type ValidationIssue } from './limits.ts'

export interface AssetDigest { path: string; bytes: number; sha256: string }
export interface MultiplayerSpec { maxPlayers: number; mode: 'coop' | 'versus' | 'party' | 'mixed' }
// Reserve the complete local digest namespace, even for otherwise valid store slugs.
export function validMultiplayer(gameId: unknown, value: unknown): value is MultiplayerSpec {
  if (typeof gameId !== 'string' || gameId.length > 45 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(gameId) ||
      /^local-[0-9a-f]{16}$/.test(gameId) || !value || typeof value !== 'object' || Array.isArray(value)) return false
  const spec = value as MultiplayerSpec
  return Object.keys(spec).length === 2 && Object.hasOwn(spec, 'maxPlayers') && Object.hasOwn(spec, 'mode') &&
    Number.isInteger(spec.maxPlayers) && spec.maxPlayers >= 2 && spec.maxPlayers <= 8 &&
    ['coop', 'versus', 'party', 'mixed'].includes(spec.mode)
}
export interface ReleaseManifest {
  multiplayer?: MultiplayerSpec
  format: 1
  gameId: string
  releaseId: string
  version: string
  title: string
  creator: string
  sdk: { min: string; maxExclusive: string }
  entry: string
  artwork: string
  saveSchema: number
  controls: string[]
  shell: string
  assets: AssetDigest[]
}
export function validAssetPath(path: unknown): path is string {
  return typeof path === 'string' && path.length <= MD01_LIMITS.maxPathLength && path === path.normalize('NFC') &&
    !/[\\:%?#\x00-\x1f\x7f<>"|*]/.test(path) && path.split('/').every(p => !!p && p.trim() === p && !p.endsWith('.'))
}
export function pathError(path: string) {
  return issue('E-13', 'Unsafe, duplicate or non-canonical asset path', 'Use a unique relative path of ≤128 characters without traversal.', path)
}
export async function sha256(data: Uint8Array) {
  const bytes = data.buffer instanceof ArrayBuffer ? data as Uint8Array<ArrayBuffer> : Uint8Array.from(data)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

// SemVer precedence ignores build metadata. Numeric prerelease identifiers sort
// before textual ones; avoid losing precision for large numeric components.
function version(s: unknown) {
  const m = typeof s === 'string' && /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([\w-]+(?:\.[\w-]+)*))?(?:\+[0-9a-z-]+(?:\.[0-9a-z-]+)*)?$/i.exec(s)
  if (!m || m[4]?.split('.').some(x => /^0\d+$/.test(x) || x.includes('_'))) return null
  return { main: m.slice(1, 4), pre: m[4]?.split('.') ?? [] }
}
type Version = NonNullable<ReturnType<typeof version>>
function compare(a: Version, b: Version) {
  function cmp(x: string, y: string) {
    if (x === y) return 0
    const nx = /^\d+$/.test(x), ny = /^\d+$/.test(y)
    if (nx !== ny) return nx ? -1 : 1
    if (nx && x.length !== y.length) return x.length - y.length
    return x < y ? -1 : 1
  }
  for (let i = 0; i < 3; i++) {
    const diff = cmp(a.main[i], b.main[i])
    if (diff) return diff
  }
  if (!a.pre.length || !b.pre.length) return b.pre.length - a.pre.length
  for (let i = 0; i < Math.min(a.pre.length, b.pre.length); i++) {
    const diff = cmp(a.pre[i], b.pre[i])
    if (diff) return diff
  }
  return a.pre.length - b.pre.length
}
export function sdkCompatible(range: ReleaseManifest['sdk'], host = MD01_SDK_VERSION) {
  const min = version(range?.min), max = version(range?.maxExclusive), current = version(host)
  return !!(min && max && current && compare(min, current) <= 0 && compare(current, max) < 0)
}
const text = (v: unknown): v is string => typeof v === 'string' && !!v.trim()
export function validateManifest(path: string, data: Uint8Array, files: Map<string, AssetDigest>) {
  const issues: ValidationIssue[] = []
  const release = path === 'manifest.json'
  const invalid = (msg: string) => issues.push(issue('E-09', msg, `Correct ${path} and regenerate the manifest.`, path))
  let m
  try { m = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data)) } catch { /* rejected below */ }
  if (!m || typeof m !== 'object' || Array.isArray(m)) {
    invalid('Expected a UTF-8 JSON object')
    return { issues, saveBytes: 0 }
  }
  if (m.multiplayer !== undefined && (!validMultiplayer(release ? m.gameId : m.id ?? m.gameId, m.multiplayer) ||
      (m.id !== undefined && m.gameId !== undefined && m.id !== m.gameId))) {
    invalid('Invalid multiplayer capability or game ID (2–8 players, coop/versus/party/mixed, canonical slug ≤45)')
  }
  if (!text(m.title) || !text(release ? m.gameId : m.id ?? m.gameId)) invalid('Missing title or game ID')
  if (!release && m.version !== undefined && !version(m.version)) invalid('Invalid game version')
  if (release && (m.format !== 1 || !version(m.version) || !text(m.releaseId) || !text(m.creator) ||
      !text(m.shell) || !Array.isArray(m.controls) || !m.controls.every(text))) invalid('Expected Format 1 release metadata')
  if ((release || m.saveSchema !== undefined) && !(Number.isSafeInteger(m.saveSchema) && m.saveSchema >= 0)) invalid('Expected non-negative integer saveSchema')
  const sdk = m.sdk !== undefined ? m.sdk : release ? undefined : m.sdkRequired ?? m.sdkVersion
  if (!release && typeof sdk === 'string') {
    const min = version(sdk)
    if (!min || compare(min, version(MD01_SDK_VERSION)!) > 0) issues.push(issue('E-10', `Requires SDK ${sdk}`, `Target ${MD01_SDK_VERSION}.`, path))
  } else if (release || sdk !== undefined) {
    if (!version(sdk?.min) || !version(sdk?.maxExclusive)) invalid('Expected SemVer sdk.min and sdk.maxExclusive')
    else if (!sdkCompatible(sdk)) issues.push(issue('E-10', `SDK ${MD01_SDK_VERSION} outside [${sdk.min}, ${sdk.maxExclusive})`, 'Retarget the SDK range and retest.', path))
  }
  const entry = release ? m.entry : m.entry ?? (files.has('index.html') ? 'index.html' : undefined)
  const art = release ? m.artwork : m.artwork ?? m.coverArtUrl ?? m.cover
  for (const [kind, value] of [['entry', entry], ['artwork', art]]) {
    if (text(value) && !validAssetPath(value)) issues.push(pathError(value))
    if (!text(value) || !files.has(value) || ['manifest.json', 'cartridge.json'].includes(value)) {
      issues.push(issue('E-11', `Missing ${kind}: ${text(value) ? value : '(not specified)'}`, 'Provide a packaged file with the exact path and case.', path))
    }
  }
  if (release || m.assets !== undefined) {
    if (!Array.isArray(m.assets)) invalid('Expected assets array')
    else {
      const listed = new Set<string>()
      for (const asset of m.assets) {
        const key = asset?.path
        if (!validAssetPath(key) || listed.has(key) || key === path) { issues.push(pathError(typeof key === 'string' ? key : '(missing path)')); continue }
        listed.add(key)
        const actual = files.get(key)
        if (!actual || asset.bytes !== actual.bytes || typeof asset.sha256 !== 'string' || asset.sha256.toLowerCase() !== actual.sha256) {
          issues.push(issue('E-12', 'Missing asset, byte count or SHA-256 mismatch', 'Restore the trusted asset or regenerate the release manifest.', key))
        }
      }
      if (release) for (const key of files.keys()) {
        if (key !== path && !listed.has(key)) issues.push(issue('E-12', 'Unlisted release asset', 'Remove the file or regenerate the manifest.', key))
      }
    }
  }
  const saveBytes = m.saveBytes ?? m.maxSaveBytes ?? m.save?.maxBytes ?? 0
  if (!Number.isSafeInteger(saveBytes) || saveBytes < 0) invalid('Invalid save byte budget')
  return { issues, saveBytes: Number.isSafeInteger(saveBytes) ? saveBytes : 0 }
}
