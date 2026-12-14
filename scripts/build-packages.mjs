import { syncLink } from './sync-link.mjs'
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

export const sdk = resolve(import.meta.dirname, '..')
export const engines = ['hal', 'audio', 'stage', 'velocity', 'horizon']
export const libraries = [...engines, 'validator']
const tsc = resolve(dirname(fileURLToPath(import.meta.resolve('typescript/package.json'))), 'bin/tsc')

// The starter builds only the browser libraries, into its own staging tree.
export function buildPackages(names = libraries, vendorDir) {
  if (names.includes('hal')) syncLink(true)
  for (const name of names) {
    if (!libraries.includes(name)) throw Error(`Unknown SDK library: ${name}`)
    const rootDir = resolve(sdk, 'packages', name, 'src')
    const outDir = vendorDir ? resolve(vendorDir, name) : resolve(rootDir, '../dist')
    rmSync(outDir, { recursive: true, force: true })
    mkdirSync(outDir, { recursive: true })
    const config = resolve(outDir, 'tsconfig.json')
    writeFileSync(config, JSON.stringify({
      extends: resolve(sdk, 'tsconfig.base.json'),
      compilerOptions: {
        rootDir, outDir, paths: {}, types: name === 'validator' ? ['node'] : [],
        noEmit: false, noEmitOnError: true, rewriteRelativeImportExtensions: true,
        declaration: true, declarationMap: !vendorDir,
      },
      include: [`${rootDir}/**/*.ts`],
    }))
    try {
      execFileSync(process.execPath, [tsc, '-p', config], { cwd: sdk, stdio: 'inherit' })
    } finally {
      rmSync(config)
    }
    // tsc rewrites runtime imports but retains .ts specifiers in declarations.
    // Use .js there too so NodeNext resolves siblings without the sources.
    for (const file of readdirSync(outDir, { recursive: true })) {
      if (!file.endsWith('.d.ts')) continue
      const path = resolve(outDir, file)
      const text = readFileSync(path, 'utf8')
      writeFileSync(path, text.replace(/(['"]\.\.?\/[^'"]+)\.ts(['"])/g, '$1.js$2'))
    }
    if (!vendorDir) cpSync(resolve(sdk, 'LICENSE'), resolve(outDir, 'LICENSE'))
    console.log(`Built @mdeck/${name}`)
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  buildPackages(process.argv.length > 2 ? process.argv.slice(2) : libraries)
}
