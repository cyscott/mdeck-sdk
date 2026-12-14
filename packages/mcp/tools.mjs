import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkBudget, mipmappedBytes, rgbaBytes } from '../validator/src/index.ts'
import {
  validateDirectory,
  generateManifest,
  writeManifest,
  inspectDirectory,
  preflightPublish,
} from '../validator/src/node.ts'
import { cartridgeRunners } from '../cli/run.mjs'
import { scaffoldGame, templates } from '../cli/scaffold.mjs'
import { OPTIMIZE_PROFILES, optimizeAssets } from '../cli/optimize.mjs'

import { api, authStatus, gamePath, login, publisher, publishGame, quality, updateGame } from '../cli/cloud.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const contracts = {
  hal: ['packages/hal/src/index.ts', 'packages/hal/src/types.ts'],
  limits: ['packages/hal/src/limits.ts'],
  input: ['packages/hal/src/input.ts'],
  net: ['packages/hal/src/net.ts'],
  mcard: ['packages/hal/src/mcard.ts'],
  audio: ['packages/audio/src/index.ts'],
  stage: ['packages/stage/src/index.ts', 'packages/stage/src/stage.ts'],
  velocity: ['packages/velocity/src/index.ts', 'packages/velocity/src/vehicle.ts'],
  horizon: ['packages/horizon/src/index.ts'],
  manifest: ['packages/validator/src/manifest.ts'],
  starter: [
    'templates/minimal-2d/game.ts',
    'templates/minimal-2d/src/main.ts',
    'templates/minimal-2d/main.ts',
    'packages/cli/scaffold.mjs',
  ],
}
async function readContract(name) {
  if (!Object.hasOwn(contracts, name)) throw Error('Unknown SDK contract')
  const parts = []
  for (const path of contracts[name]) {
    try {
      parts.push(`// ${path}\n` + (await fs.readFile(join(root, path), 'utf8')))
    } catch (e) {
      if (e.code !== 'ENOENT') throw e
    }
    if (name === 'starter' && parts.length) break
  }
  if (!parts.length) throw Error(`Missing SDK source for ${name}`)
  return parts.join('\n\n')
}
async function documents() {
  const dir = join(root, 'docs'),
    docs = []
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    if (!entry.isFile() || !/\.(md|txt)$/i.test(entry.name)) continue
    const text = await fs.readFile(join(dir, entry.name), 'utf8')
    const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? ''
    const field = (name) =>
      new RegExp(`^${name}: *(.+)$`, 'm')
        .exec(front)?.[1]
        ?.trim()
        .replace(/^['"]|['"]$/g, '')
    const docId = field('docId') ?? entry.name.match(/^MD01-[A-Z]+-\d+/)?.[0] ?? entry.name.split('.')[0]
    const slug = field('slug') ?? entry.name.replace(/\.[^.]*$/, '').toLowerCase()
    const title = field('title') ?? /^# (.+)/m.exec(text)?.[1] ?? slug
    docs.push({ docId, slug, title, uri: `mdeck://docs/${slug}`, text })
  }
  return docs.sort((a, b) => a.docId.localeCompare(b.docId))
}
async function readDoc(key) {
  const doc = (await documents()).find((d) => [d.docId, d.slug].some((v) => v.toLowerCase() === key.toLowerCase()))
  if (!doc) throw Error('Unknown volume. Use list_docs to see installed manuals.')
  return doc.text
}
export async function resources() {
  return [
    ...(await documents()).map((d) => ({ uri: d.uri, name: `${d.docId} ${d.title}`, mimeType: 'text/markdown' })),
    ...Object.keys(contracts).map((name) => ({ uri: `mdeck://contracts/${name}`, name, mimeType: 'text/plain' })),
  ]
}
export async function readResource(uri) {
  const match = /^mdeck:\/\/(docs|contracts)\/([\w.-]+)$/.exec(uri)
  if (!match) throw Error('Unknown resource URI')
  const doc = match[1] === 'docs'
  return {
    uri,
    mimeType: doc ? 'text/markdown' : 'text/plain',
    text: await (doc ? readDoc : readContract)(match[2]),
  }
}

function budget(a) {
  let rgba = 0,
    vram = 0,
    width = a.maxTextureWidth ?? 0,
    height = a.maxTextureHeight ?? 0
  const textures = [...(a.textures ?? [])]
  if (a.textureWidth || a.textureHeight) textures.push({ width: a.textureWidth, height: a.textureHeight })
  for (const t of textures) {
    if (!t.width || !t.height) throw Error('Textures require both dimensions')
    rgba += rgbaBytes(t.width, t.height) * (t.count ?? 1)
    vram += mipmappedBytes(t.width, t.height) * (t.count ?? 1)
    width = Math.max(width, t.width)
    height = Math.max(height, t.height)
  }
  const metrics = {
    compressedBytes: a.compressedBytes ?? a.uncompressedBytes ?? 0,
    residentEstimateBytes: Math.max(a.residentBytes ?? 0, (a.uncompressedBytes ?? 0) + vram),
    assetCount: a.assetCount ?? 0,
    largestAssetBytes: a.largestAssetBytes ?? a.singleAssetBytes ?? 0,
    maxTextureWidth: Math.max(width, a.maxTextureEdge ?? 0),
    maxTextureHeight: height,
    saveBytes: a.saveBytes ?? 0,
    rgbaBytes: rgba,
    textureVramBytes: vram,
  }
  if (Object.values(metrics).some((n) => !Number.isSafeInteger(n)))
    throw Error('Budget exceeds safe integer range')
  const errors = checkBudget(metrics)
  return { passed: !errors.length, status: errors.length ? 'REJECTED' : 'PASS', errors, metrics }
}

const string = { type: 'string', minLength: 1 },
  bool = { type: 'boolean' }
const int = { type: 'integer', minimum: 0 },
  positive = { type: 'integer', minimum: 1 }
const object = (properties, required = []) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
})
const project = object({ projectDir: string }, ['projectDir'])
const inputs = object({
  compressedBytes: int,
  uncompressedBytes: int,
  residentBytes: int,
  assetCount: int,
  largestAssetBytes: int,
  singleAssetBytes: int,
  saveBytes: int,
  maxTextureEdge: int,
  maxTextureWidth: int,
  maxTextureHeight: int,
  textureWidth: positive,
  textureHeight: positive,
  textures: {
    type: 'array',
    items: object({ width: positive, height: positive, count: positive }, ['width', 'height']),
  },
})
const registry = new Map()
function register(name, description, inputSchema, call) {
  registry.set(name, { name, description, inputSchema, call })
}
register('list_docs', 'List installed MD-01 Developer Manual codes, slugs and titles.', object({}), async () =>
  (await documents()).map(({ text, ...metadata }) => metadata),
)
register(
  'read_doc',
  'Read a manual by docId (e.g. MD01-DOC-01, MD01-DOC-09, MD01-DOC-14, MD01-DOC-15) or slug (llms, hardware, trc, multiplayer, craft, assets, packaging, mcp, publishing). Start with slug "llms" for a compact cheat-sheet.',
  object({ docId: string, slug: string, id: string }),
  (a) => readDoc(a.docId ?? a.slug ?? a.id ?? ''),
)
register(
  'read_contract',
  'Read actual TypeScript source for a named SDK contract.',
  object({ name: { ...string, enum: Object.keys(contracts) } }, ['name']),
  (a) => readContract(a.name),
)
register(
  'check_budget',
  'Calculate E-01…E-06. Use integer bytes, residentBytes for total RAM or uncompressedBytes plus textures for RGBA8 mip estimates. Omitted counters default to zero.',
  inputs,
  budget,
)
register('validate_project', 'Run static TRC validation and return all failures and fixes.', project, (a) =>
  validateDirectory(a.projectDir),
)
register(
  'inspect_assets',
  'List asset SHA-256, bytes, dimensions, mipmapped VRAM and GLB triangle counts.',
  project,
  async (a) => {
    const { report, ...metrics } = await inspectDirectory(a.projectDir)
    return { ...metrics, status: report.status, errors: report.errors }
  },
)
register(
  'optimize_assets',
  'Locally resize loose/GLB textures (<=512px default, <=1024px cap) and decimate high-poly GLB meshes (Meshy, Tripo, Nano Banana) to MD-01 budgets. Zero AI tokens or network calls.',
  object({
    path: string,
    projectDir: string,
    out: string,
    profile: { ...string, enum: Object.keys(OPTIMIZE_PROFILES) },
    maxTexturePx: { type: 'integer', minimum: 64, maximum: 1024 },
    maxTriangles: { type: 'integer', minimum: 100, maximum: 150000 },
    maxTotalTriangles: { type: 'integer', minimum: 100, maximum: 150000 },
    quality: { type: 'integer', minimum: 40, maximum: 100 },
    dryRun: bool,
    recompress: bool,
  }),
  (a) => {
    const target = a.path ?? a.projectDir
    if (!target) throw Error('Provide path or projectDir')
    return optimizeAssets(target, a)
  },
)
register(
  'generate_manifest',
  'Generate a deterministic Format 1 manifest, optionally write manifest.json.',
  object({ projectDir: string, write: bool }, ['projectDir']),
  async (a) => {
    const m = await generateManifest(a.projectDir)
    if (a.write) await writeManifest(a.projectDir, m)
    return m
  },
)
register(
  'scaffold_game',
  'Create a starter cartridge in a new or empty directory only.',
  object({ targetDir: string, template: { ...string, enum: templates }, title: string, id: string }, [
    'targetDir',
    'template',
  ]),
  scaffoldGame,
)
register(
  'preflight_publish',
  'Dry-run packaging and local publishing checks for https://mdeck.games.',
  project,
  async (a) => ({ ...(await preflightPublish(a.projectDir)), publisher }),
)
const list = { type: 'array', items: string },
  fraction = { type: 'number', minimum: 0, maximum: 1 }
const metadata = object({
  title: string,
  subtitle: string,
  tagline: string,
  description: string,
  genre: string,
  category: string,
  players: string,
  releaseYear: string,
  controls: list,
  features: list,
  boxAspect: { ...string, enum: ['portrait', 'landscape'] },
  shellPreset: string,
  shellHex: string,
  shellAttenuationHex: string,
  shellTransmission: fraction,
  shellRoughness: fraction,
  pcbHex: string,
  accentHex: string,
  labelCropY: fraction,
  contentRating: { ...string, enum: ['E', 'E10+', 'T'] },
  descriptors: list,
  license: string,
  websiteUrl: string,
  sourceUrl: string,
  visibility: { ...string, enum: ['draft', 'unlisted', 'published'] },
  screenshots: { type: 'array', items: object({ key: string, caption: string }, ['key']) },
})
const assets = { cover: string, label: string, screenshots: list, metadata }
const source = { projectDir: string, mcart: string }
function cartridge(a) {
  if (!!a.projectDir === !!a.mcart) throw Error('Provide exactly one of projectDir or mcart')
  return a.projectDir || a.mcart
}
register(
  'mdeck_auth_status',
  'Check the local MDeck login with mdeck.games without exposing credentials.',
  object({}),
  authStatus,
)
register(
  'mdeck_login_url',
  'Start a local desktop approval listener. Ask the user to visit the returned URL.',
  object({}),
  () => login({ client: 'mcp' }),
)
register(
  'mdeck_publish_game',
  'Validate and publish a staged game or .mcart with Game Box and optional artwork to mdeck.games. Request explicit approval before publishing.',
  object({ ...source, ...assets, version: string, changelog: string, shell: string, dryRun: bool }),
  (a) => publishGame(cartridge(a), a),
)
register(
  'mdeck_update_game_metadata',
  'Edit your Game Box, artwork, shell, visibility or screenshot order without uploading a build.',
  object({ gameId: string, ...assets }, ['gameId']),
  updateGame,
)
register('mdeck_list_my_games', 'List your games, versions, QA, plays and downloads.', object({}), () =>
  api('/studio/games'),
)
register(
  'mdeck_get_game_analytics',
  'Get daily and per-release creator analytics.',
  object({ gameId: string }, ['gameId']),
  (a) => api(gamePath(a.gameId) + '/analytics'),
)
register(
  'mdeck_run_quality_check',
  'Playtest a local projectDir or .mcart in sandboxed Chromium; optionally save screenshots and report.',
  object({ ...source, out: string }),
  (a) => quality(cartridge(a), a.out),
)

const runners = cartridgeRunners()
register(
  'mdeck_run_cartridge',
  'Validate and play a local .mcart or stage in the MD-01 Devkit. Returns multiplayer capability; MD-Link uses the built-in local loopback relay only. Open and watch default to true. Every reboot plays the 3.4s BIOS sequence.',
  object({ path: string, port: { ...int, maximum: 65535 }, open: bool, watch: bool }, ['path']),
  runners.run,
)
register(
  'mdeck_stop_cartridge',
  'Stop the local MD-01 Devkit at this URL, or all running devkits when omitted.',
  object({ url: string }),
  (a) => runners.stop(a.url),
)

// Validate the same JSON Schema subset exposed by tools/list; never evaluate inputs.
function validate(schema, value, path) {
  const invalid = () => {
    throw Error(`Invalid ${path}: expected ${schema.type}`)
  }
  if (schema.enum && !schema.enum.includes(value)) invalid()
  switch (schema.type) {
    case 'number':
      if (!Number.isFinite(value) || value < schema.minimum || value > schema.maximum) invalid()
      break
    case 'integer':
      if (!Number.isSafeInteger(value) || value < schema.minimum || value > schema.maximum) invalid()
      break
    case 'string':
      if (typeof value !== 'string' || !value.trim()) invalid()
      break
    case 'boolean':
      if (typeof value !== 'boolean') invalid()
      break
    case 'array':
      if (!Array.isArray(value)) invalid()
      value.forEach((v, i) => validate(schema.items, v, `${path}[${i}]`))
      break
    case 'object':
      if (!value || Array.isArray(value) || typeof value !== 'object') invalid()
      for (const key of schema.required) if (!Object.hasOwn(value, key)) throw Error(`Missing ${key}`)
      for (const [key, child] of Object.entries(value)) {
        if (!Object.hasOwn(schema.properties, key)) throw Error(`Unknown argument ${key}`)
        validate(schema.properties[key], child, `${path}.${key}`)
      }
  }
}
export const tools = Array.from(registry.values(), ({ call, ...tool }) => tool)
export async function callTool(name, args) {
  const tool = registry.get(name)
  if (!tool) throw Error('Unknown tool')
  validate(tool.inputSchema, args, 'arguments')
  const value = await tool.call(args)
  return { content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }] }
}
