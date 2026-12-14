import { execFileSync, spawnSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { buildPackages, libraries, sdk } from './build-packages.mjs'

const read = path => JSON.parse(readFileSync(resolve(sdk, path, 'package.json'), 'utf8'))
const { version } = read('.')
const npm = (args) => execFileSync('npm', args, { cwd: sdk, encoding: 'utf8' })
const registry = 'https://registry.npmjs.org/'
execFileSync(process.execPath, ['scripts/sync-link.mjs', '--check'], { cwd: sdk, stdio: 'inherit' })
// Dry runs skip lifecycle hooks. Stage the same allowlisted files as CLI prepack.
execFileSync(process.execPath, ['scripts/stage-link-template.mjs'], { cwd: sdk, stdio: 'inherit' })
buildPackages()

async function check(name, pkg, tarball) {
  const errors = []
  const files = new Set(tarball.files.map(file => file.path))
  const requireFile = path => { if (!files.has(path)) errors.push(`missing ${path}`) }
  requireFile('package.json')
  for (const path of files) {
    if (/(^|\/)(?:tests?|__tests__|node_modules|coverage|\.git|\.env|\.DS_Store)(\/|\.|$)|\.(?:spec|test)\.|\.(?:tgz|log|tsbuildinfo)$/i.test(path))
      errors.push(`unwanted ${path}`)
  }
  if (tarball.name !== `@mdeck/${name}` || tarball.version !== pkg.version || pkg.type !== 'module')
    errors.push('invalid package identity or module type')
  for (const [key, value] of Object.entries(pkg.dependencies ?? {})) {
    if (key.startsWith('@mdeck/') && value !== version) errors.push(`${key} must pin ${version}`)
  }
  // Binaries and the separately staged publishing service are inspected too,
  // but are not part of the six-library npm release.
  if (pkg.bin) {
    for (const entry of Object.values(pkg.bin)) requireFile(entry.replace(/^\.\//, ''))
  } else {
    requireFile('dist/index.js')
    requireFile('dist/index.d.ts')
  }
  if (name === 'cli') {
    for (const file of ['run.mjs', 'linkBrowser.mjs', 'roomsRelay.mjs', 'scaffold.mjs']) requireFile(file)
    for (const file of ['build.mjs', 'cartridge.json', 'cover.svg', 'game.ts', 'index.html', 'package.json'])
      requireFile('dist/templates/link-coop/' + file)
  }
  if (name === 'hal') {
    requireFile('dist/net.d.ts')
    const declarations = file => readFileSync(resolve(sdk, 'packages/hal/dist', file), 'utf8')
    if (!/export \* from ['"]\.\/net\.js['"]/.test(declarations('index.d.ts')) ||
        !/export declare function interpolatePose/.test(declarations('net.d.ts')) ||
        !/export interface MDeckNetPort/.test(declarations('net.d.ts')))
      errors.push('missing MD-Link public declarations')
    const hal = await import(pathToFileURL(resolve(sdk, 'packages/hal/dist/index.js')))
    if (typeof hal.interpolatePose !== 'function') errors.push('missing interpolatePose runtime export')
  }
  if (!libraries.includes(name)) return errors
  if (pkg.version !== version || pkg.license !== 'MIT' || !pkg.description || pkg.engines?.node !== '>=24' ||
      pkg.homepage !== 'https://mdeck.games' || pkg.publishConfig?.access !== 'public' ||
      pkg.repository?.directory !== `packages/${name}` ||
      pkg.repository.url !== 'git+https://github.com/cyscott/mdeck-sdk.git') errors.push('invalid npm metadata')
  if (['stage', 'horizon', 'velocity'].includes(name) && pkg.peerDependencies?.three !== '>=0.170.0')
    errors.push('missing Three.js peer')
  if (pkg.types !== './dist/index.d.ts') errors.push('invalid types entry')
  for (const file of files) {
    if (!/^(?:package\.json|README\.md|dist\/LICENSE|src\/[\w/-]+\.ts|dist\/[\w/-]+\.(?:js|d\.ts(?:\.map)?))$/.test(file))
      errors.push(`unexpected file ${file}`)
    if (file.endsWith('.js')) {
      requireFile(file.replace(/\.js$/, '.d.ts'))
      requireFile(file.replace(/\.js$/, '.d.ts.map'))
    }
  }
  const entries = name === 'validator' ? ['index', 'node'] : ['index']
  for (const entry of entries) {
    const key = entry === 'index' ? '.' : `./${entry}`
    const target = pkg.exports?.[key]
    const base = `dist/${entry}`
    if (target?.import !== `./${base}.js` || target?.types !== `./${base}.d.ts`) errors.push(`invalid export ${key}`)
    requireFile(`${base}.js`)
    if (files.has(`${base}.js`)) await import(pathToFileURL(resolve(sdk, 'packages', name, `${base}.js`)))
  }
  return errors
}

const ready = []
const dirs = readdirSync(resolve(sdk, 'packages'), { withFileTypes: true }).filter(d => d.isDirectory())
for (const { name } of dirs) {
  const path = `./packages/${name}`
  const pkg = read(path)
  if (pkg.private) continue
  // Prepack for these libraries is the same build we just ran.
  const [tarball] = JSON.parse(npm(['pack', path, '--dry-run', '--json', '--ignore-scripts']))
  const errors = await check(name, pkg, tarball)
  const info = `${tarball.id}: ${tarball.files.length} files, ${tarball.size} bytes`
  if (!libraries.includes(name)) {
    if (name === 'cli') {
      if (errors.length) process.exitCode = 1
      else console.log('PASS CLI MD-Link runner and link-coop package inventory')
    }
    console.log(`SEPARATE RELEASE ${info} — ${errors.join(', ') || 'not certified by this library check'}`)
  } else if (errors.length) {
    console.error(`BLOCKED ${info} — ${errors.join(', ')}`)
  } else {
    ready.push(path)
    console.log(`PASS ${info}`)
  }
}
if (ready.length !== libraries.length) process.exitCode = 1
console.log(`Library dry runs: ${ready.length}/${libraries.length} ready locally. Nothing published.`)
const auth = spawnSync('npm', ['whoami', '--registry', registry, '--fetch-retries=0'], {
  cwd: sdk, encoding: 'utf8', timeout: 10000,
})
if (auth.status === 0) console.log(`npm authenticated as ${auth.stdout.trim()} at ${registry}`)
else if (/ENEEDAUTH|E401|E403/.test(auth.stderr ?? '')) console.log(`npm auth missing or denied. Run npm login --registry=${registry}`)
else console.log('npm auth unverified: registry unavailable or whoami failed. Check npm whoami before publishing.')
console.log('After confirming npm auth, @mdeck access and unused versions, run from the SDK root:')
for (const path of ready) console.log(`npm publish ${path} --access public --registry=${registry}`)
