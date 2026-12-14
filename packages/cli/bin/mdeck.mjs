#!/usr/bin/env node
import { basename, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import {
  formatValidationReport,
  MD01_ERROR_CODES,
  MD01_LIMITS as limits,
  MD01_SDK_VERSION,
} from '@mdeck/validator'
import {
  generateManifest,
  inspectDirectory,
  packMcart,
  preflightPublish,
  validateDirectory,
  writeManifest,
} from '@mdeck/validator/node'
import { scaffoldGame, templates } from '../scaffold.mjs'
import { runCommand } from '../run.mjs'
import { formatOptimizeReport, OPTIMIZE_PROFILES, optimizeAssets } from '../optimize.mjs'

const help = `MD-01 Developer Kit ${MD01_SDK_VERSION}
  mdeck limits
  mdeck init <dir> [--template ${templates.join('|')}]
  mdeck optimize [dir|file] [--out <dir|file>] [--profile ${Object.keys(OPTIMIZE_PROFILES).join('|')}]
    [--max-texture N] [--max-tris N] [--max-total-tris N] [--quality N] [--recompress] [--dry-run] [--json]
  mdeck validate [dir|archive] [--json] [--compressed-bytes N]
  mdeck inspect [dir|archive]
  mdeck manifest [dir] [--write]
  mdeck pack [dir] [--out <file.mcart>]
  mdeck run [dir|archive] [--port N] [--no-open] [--watch] [--allow-fault] [--net wss://relay-host]
    Alias: mdeck play · forced 3.4s MD-01 boot on every launch and reload
  mdeck publish-check [dir|archive]
  mdeck login [--token <token>] [--host https://mdeck.games]
  mdeck logout | whoami | games
  mdeck qa <dir|archive> [--out <dir>]
  mdeck publish [dir|archive] [--host <origin>] [--version <version>] [--changelog <text>]
    [--shell <preset>] [--cover <file>] [--label <file>] [--screenshots <files,comma-separated>] [--dry-run]`
const print = console.log
function bar(label, n, max) {
  const bars = Math.min(20, Math.floor((n / max) * 20))
  print(
    `${label.padEnd(12)} [${'#'.repeat(bars)}${'.'.repeat(20 - bars)}] ${((n * 100) / max).toFixed(1)}%  ${n}/${max}`,
  )
}
async function main() {
  const [command, ...args] = process.argv.slice(2)
  if (!command || ['--help', '-h', 'help'].includes(command)) return print(help)
  if (command === 'run' || command === 'play') return runCommand(args)
  const string = { type: 'string' },
    boolean = { type: 'boolean' }
  const options = {
    login: { token: string, host: string },
    logout: {},
    whoami: {},
    games: {},
    qa: { out: string },
    publish: {
      host: string,
      version: string,
      changelog: string,
      shell: string,
      cover: string,
      label: string,
      screenshots: { ...string, multiple: true },
      'dry-run': boolean,
    },
    init: { template: string },
    optimize: {
      out: string,
      profile: string,
      'max-texture': string,
      'max-tris': string,
      'max-total-tris': string,
      quality: string,
      recompress: boolean,
      'dry-run': boolean,
      json: boolean,
    },
    validate: { json: boolean, 'compressed-bytes': string },
    pack: { out: string },
    manifest: { write: boolean },
    limits: {},
    inspect: {},
    'publish-check': {},
  }
  if (!Object.hasOwn(options, command)) throw Error(help)
  const { values, positionals } = parseArgs({ args, options: options[command], allowPositionals: true })
  if (positionals.length > 1 || (command === 'init' && !positionals.length)) throw Error(help)
  const dir = resolve(positionals[0] ?? '.')
  const { api, login, logout, publishGame, quality } = [
    'login',
    'logout',
    'whoami',
    'games',
    'qa',
    'publish',
  ].includes(command)
    ? await import('../cloud.mjs')
    : {}
  switch (command) {
    case 'login':
      return print('Signed in as @' + (await login(values)).handle)
    case 'logout':
      await logout()
      return print('Signed out')
    case 'whoami':
      return print((await api('/auth/me')).account)
    case 'games':
      return console.table(
        (await api('/studio/games')).games.map(
          ({
            id,
            title,
            version,
            sealOfQuality,
            plays,
            downloads,
            visibility,
            qaStatus,
            pendingQaStatus,
          }) => ({
            id,
            title,
            version,
            sealOfQuality,
            plays,
            downloads,
            qa: pendingQaStatus || qaStatus,
            visibility,
          }),
        ),
      )
    case 'qa': {
      const report = await quality(dir, values.out || 'qa-output')
      print(JSON.stringify(report, null, 2))
      process.exitCode = report.passed ? 0 : report.verdict === 'reject' ? 1 : 2
      break
    }
    case 'publish': {
      const result = await publishGame(dir, {
        ...values,
        dryRun: values['dry-run'],
        screenshots: values.screenshots?.flatMap((s) => s.split(',')),
      })
      if (result.dryRun)
        return print(
          'DRY RUN',
          result.game.id,
          result.version,
          result.assets,
          formatValidationReport(result.trc),
        )
      print(
        `QA ${result.qaStatus} // Seal of Quality: ${result.sealOfQuality ? 'YES' : 'NO'} // ${result.url}`,
      )
      for (const reason of result.qa.reasons) print(reason)
      if (result.qa.verdict === 'reject') process.exitCode = 1
      break
    }
    case 'limits':
      print(`MD-01 // FROZEN SILICON // SDK ${MD01_SDK_VERSION}`)
      for (const [key, value] of Object.entries(limits)) print(`${key.padEnd(28)} ${value}`)
      for (const [code, name] of Object.entries(MD01_ERROR_CODES)) print(`${code}  ${name}`)
      break
    case 'init': {
      const game = await scaffoldGame({ targetDir: dir, template: values.template })
      print(`Created ${game.template}${game.builtIn ? ' (built-in)' : ''}: ${game.targetDir}`)
      break
    }
    case 'optimize': {
      const parseIntFlag = (flag) => {
        const raw = values[flag]
        if (raw === undefined) return undefined
        if (!/^\d+$/.test(raw)) throw Error(`Expected integer for --${flag}`)
        return Number(raw)
      }
      const report = await optimizeAssets(dir, {
        out: values.out ? resolve(values.out) : undefined,
        profile: values.profile,
        maxTexturePx: parseIntFlag('max-texture'),
        maxTriangles: parseIntFlag('max-tris'),
        maxTotalTriangles: parseIntFlag('max-total-tris'),
        quality: parseIntFlag('quality'),
        recompress: values.recompress,
        dryRun: values['dry-run'],
      })
      print(values.json ? JSON.stringify(report, null, 2) : formatOptimizeReport(report))
      if (report.summary.failedFiles > 0) process.exitCode = 1
      break
    }
    case 'validate':
    case 'publish-check': {
      const n = values['compressed-bytes']
      if (n !== undefined && !/^\d+$/.test(n)) throw Error('Expected --compressed-bytes N')
      const report =
        command === 'publish-check'
          ? await preflightPublish(dir)
          : await validateDirectory(dir, n === undefined ? {} : { compressedBytes: Number(n) })
      if (command === 'publish-check')
        print(
          'https://mdeck.games // LOCAL PUBLISH PREFLIGHT — rights, runtime QA and live policy review still required',
        )
      print(values.json ? JSON.stringify(report, null, 2) : formatValidationReport(report))
      if (!report.passed) process.exitCode = 1
      break
    }
    case 'inspect': {
      const m = await inspectDirectory(dir)
      print('MD-01 // ASSET TABLE     BYTES  PATH  SHA-256')
      for (const f of m.files) print(`${String(f.bytes).padStart(12)}  ${f.path}  ${f.sha256}`)
      print('TEXTURES // RGBA8 + MIPMAPPED VRAM')
      for (const t of m.textures)
        print(`${t.path} ${t.width}×${t.height} ${t.rgbaBytes} B → ${t.vramBytes} B`)
      print('LARGEST FILES')
      for (const f of m.largestFiles) print(`${f.path}: ${f.bytes} B`)
      bar(m.compressedEstimated ? 'MCart (est)' : 'MCart', m.compressedBytes, limits.maxCompressedBytes)
      bar('RAM', m.residentEstimateBytes, limits.maxResidentBytes)
      bar('Files', m.assetCount, limits.maxAssetCount)
      bar('GLB tris', m.glbTriangles, limits.hardTrianglesCeiling)
      if (!m.report.passed) {
        print(formatValidationReport(m.report))
        process.exitCode = 1
      }
      break
    }
    case 'manifest': {
      const m = await generateManifest(dir)
      if (values.write) await writeManifest(dir, m)
      print(JSON.stringify(m, null, 2))
      break
    }
    case 'pack': {
      const path = values.out ?? `${basename(dir)}.mcart`
      const packed = await packMcart(dir, resolve(path))
      print(`PASS // ${packed.outPath} // ${packed.bytes} bytes // SHA-256 ${packed.sha256}`)
      break
    }
  }
}
main().catch((e) => {
  console.error(e.message)
  process.exitCode = 1
})
