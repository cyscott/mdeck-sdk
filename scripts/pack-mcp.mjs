// Produce one installable stdio server without requiring any @mdeck registry packages.
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { sdk, libraries, buildPackages } from './build-packages.mjs'

const output = join(sdk, 'out')
mkdirSync(output, { recursive: true })
const scratch = mkdtempSync(join(tmpdir(), 'md01-package-'))
const stage = join(scratch, 'server')
const read = p => readFileSync(join(sdk, p), 'utf8')
const json = p => JSON.parse(read(p))
function write(p, text) {
  mkdirSync(dirname(join(stage, p)), { recursive: true })
  writeFileSync(join(stage, p), text)
}
function pack(path, destination) {
  const [info] = JSON.parse(execFileSync(process.execPath, [process.env.npm_execpath,
    'pack', path, '--ignore-scripts', '--json', '--pack-destination', destination],
    { cwd: sdk, encoding: 'utf8' }))
  return info
}
try {
  buildPackages()
  const { name, version, license, homepage, engines, repository } = json('packages/mcp/package.json')
  const cli = json('packages/cli/package.json')
  const lock = json('package-lock.json').packages
  const dependencies = {}
  for (const dep of [...Object.keys(cli.dependencies), 'playwright']) {
    if (!dep.startsWith('@mdeck/')) dependencies[dep] = lock['node_modules/' + dep].version
  }
  write('package.json', JSON.stringify({
    name, version, description: 'MDeck 01 local Model Context Protocol server', type: 'module',
    license, homepage, repository, engines, bin: { 'mdeck-mcp': 'packages/mcp/bin/mdeck-mcp.mjs' },
    imports: { '#validator': './packages/validator/dist/index.js', '#validator/node': './packages/validator/dist/node.js' },
    dependencies,
  }, null, 2) + '\n')
  write('LICENSE', read('LICENSE'))
  write('README.md', read('packages/mcp/README.md'))
  // Node cannot strip TypeScript inside node_modules. Route runtime imports to
  // compiled JS, keeping original contract files as text for read_contract.
  for (const path of ['packages/mcp/bin/mdeck-mcp.mjs', 'packages/mcp/tools.mjs', 'scripts/qa-playtest.mjs',
    ...readdirSync(join(sdk, 'packages/cli')).filter(f => f.endsWith('.mjs')).map(f => 'packages/cli/' + f)]) {
    // The standalone archive has its manifest at the archive root.
    const source = path === 'packages/mcp/bin/mdeck-mcp.mjs'
      ? read(path).replace("from '../package.json'", "from '../../../package.json'")
      : read(path)
    write(path, source.replace(/from '(?:\.\.\/)+(?:packages\/)?validator\/src\/(index|node)\.ts'/g,
      (_, entry) => entry === 'index' ? "from '#validator'" : "from '#validator/node'"))
  }
  for (const file of readdirSync(join(sdk, 'docs'))) {
    if (/^(MD01-[\w-]+\.md|AGENT-STARTER-PROMPT\.md|LLMS\.txt)$/.test(file)) write('docs/' + file, read('docs/' + file))
  }
  const archives = new Map()
  for (const lib of libraries) {
    const base = 'packages/' + lib
    for (const f of readdirSync(join(sdk, base, 'src'))) {
      if (f.endsWith('.ts')) write(base + '/src/' + f, read(base + '/src/' + f))
    }
    const archive = pack('./' + base, scratch)
    if (archive.files.some(f => !/^(package.json|README.md|dist\/LICENSE|(?:src|dist)\/[\w-]+\.(?:js|ts|d\.ts(?:\.map)?))$/.test(f.path)))
      throw Error('Unexpected library file in ' + archive.name)
    archives.set(archive.name, join(scratch, archive.filename))
  }
  for (const file of readdirSync(join(sdk, 'packages/validator/dist'))) {
    if (file.endsWith('.js')) write('packages/validator/dist/' + file, read('packages/validator/dist/' + file))
  }
  // Each generated game can be moved out of the npx cache and built on its own.
  for (const template of ['minimal-2d', 'velocity-racer', 'horizon-flight', 'stage-3d', 'link-coop']) {
    const base = 'templates/' + template + '/'
    for (const file of ['index.html', 'game.ts', 'cover.svg', 'cartridge.json']) write(base + file, read(base + file))
    const pkg = json(base + 'package.json')
    pkg.dependencies['@mdeck/validator'] = json('packages/validator/package.json').version
    mkdirSync(join(stage, base, 'vendor'))
    for (const dep in pkg.dependencies) {
      if (!dep.startsWith('@mdeck/')) continue
      const file = 'vendor/' + dep.split('/')[1] + '.tgz'
      copyFileSync(archives.get(dep), join(stage, base, file))
      pkg.dependencies[dep] = 'file:./' + file
    }
    pkg.scripts.build = 'node build.mjs'
    write(base + 'package.json', JSON.stringify(pkg, null, 2) + '\n')
    write(base + 'build.mjs', read('templates/link-coop/build.mjs') + `
import { packMcart } from '@mdeck/validator/node'
const result = await packMcart('stage', 'game.mcart')
console.log('PASS', result.outPath, result.bytes, 'bytes', result.sha256)
`)
  }
  const result = pack(stage, output)
  console.log(result.filename, result.size, 'bytes', result.integrity)
} finally {
  rmSync(scratch, { recursive: true, force: true })
}
