import { randomBytes } from 'node:crypto'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { createDemoFixtures, crc32, formatValidationReport, MD01_LIMITS as limits, mipmappedBytes, parseGlb,
  readImageHeader, readZip, scanSandbox, sdkCompatible, sha256, validateArchive, validateCartridgeFiles,
  type VirtualCartridgeFile, type ValidationReport } from '../src/index.ts'
import { generateManifest, packMcart, validateDirectory, writeManifest } from '../src/node.ts'

function png(width: number, height = width) {
  const chunk = (type: string, data: Buffer) => {
    const b = Buffer.alloc(data.length + 12)
    b.writeUInt32BE(data.length); b.write(type, 4); data.copy(b, 8)
    b.writeUInt32BE(crc32(b.subarray(4, -4)), b.length - 4)
    return b
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.alloc((width + 1) * height))), chunk('IEND', Buffer.alloc(0))])
}
const meta = { id: 'rally', title: 'Rally', artwork: 'cover.png', entry: 'index.html', sdkRequired: '0.2.0', saveSchema: 1 }
function cart(overrides = {}, cover = png(512)) {
  return [{ path: 'cartridge.json', data: Buffer.from(JSON.stringify({ ...meta, ...overrides })) },
    { path: 'cover.png', data: cover }, { path: 'index.html', data: Buffer.from('<canvas></canvas>') }]
}
function rejects(r: ValidationReport, ...codes: string[]) {
  assert.equal(r.passed, false); assert.equal(r.status, 'REJECTED')
  for (const code of codes) assert.ok(r.errors.some(e => e.code === code), formatValidationReport(r))
}
function glb(image: Buffer, count = 36) {
  const json = JSON.stringify({ asset: { version: '2.0' }, buffers: [{ byteLength: image.length + 4 }],
    bufferViews: [{ buffer: 0, byteOffset: 4, byteLength: image.length }],
    images: [{ bufferView: 0, mimeType: 'image/png' }, { uri: `data:image/png;base64,${png(16).toString('base64')}` }],
    meshes: [{ primitives: [{ indices: 0 }, { mode: 5, attributes: { POSITION: 1 } }, { mode: 1 }] }],
    accessors: [{ count }, { count: 5 }] })
  const block = Buffer.from(json.padEnd(Math.ceil(json.length / 4) * 4))
  const bin = Buffer.alloc(4 + Math.ceil(image.length / 4) * 4); image.copy(bin, 4)
  const b = Buffer.alloc(28 + block.length + bin.length)
  b.write('glTF'); b.writeUInt32LE(2, 4); b.writeUInt32LE(b.length, 8)
  b.writeUInt32LE(block.length, 12); b.write('JSON', 16); block.copy(b, 20)
  b.writeUInt32LE(bin.length, 20 + block.length); b.write('BIN\0', 24 + block.length); bin.copy(b, 28 + block.length)
  return b
}

test('valid 512² cartridge: PASS, exact resident estimate and SHA-256', async () => {
  const files = cart(), r = await validateCartridgeFiles(files)
  assert.equal(r.status, 'PASS'); assert.ok(r.passed); assert.equal(r.errors.length, 0)
  const raw = files.reduce((n, f) => n + f.data.length, 0)
  assert.equal(r.metrics.textureVramBytes, 1398102); assert.equal(r.metrics.residentEstimateBytes, raw + 1398102)
  assert.equal(await sha256(Buffer.from('abc')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  assert.equal(r.metrics.files[1].sha256, await sha256(files[1].data))
})

test('JPEG SOF0/1/2 skip APP and DQT; GIF87a/89a, signed BMP, VP8/VP8L/VP8X', () => {
  const expect = (b: Buffer, format: string) => assert.deepEqual(readImageHeader(b), { format, width: 640, height: 480 })
  for (const marker of ['c0', 'c1', 'c2']) expect(Buffer.from(`ffd8ffe00006ffc00000ffdb00040001ff${marker}000b0801e0028001011100ffd9`, 'hex'), 'jpeg')
  for (const sig of ['GIF87a', 'GIF89a']) expect(Buffer.concat([Buffer.from(sig), Buffer.from('8002e001000000', 'hex')]), 'gif')
  const bmp = Buffer.alloc(54); bmp.write('BM'); bmp.writeUInt32LE(40, 14); bmp.writeInt32LE(640, 18); bmp.writeInt32LE(-480, 22)
  expect(bmp, 'bmp')
  for (const tag of ['VP8 ', 'VP8X', 'VP8L']) {
    const b = Buffer.alloc(30); b.write('RIFF'); b.writeUInt32LE(22, 4); b.write('WEBP' + tag, 8); b.writeUInt32LE(10, 16)
    if (tag === 'VP8L') { b[20] = 0x2f; b.writeUInt32LE(639 + (479 << 14), 21) }
    if (tag === 'VP8X') { b.writeUInt16LE(639, 24); b.writeUInt16LE(479, 27) }
    if (tag === 'VP8 ') Buffer.from('9d012a8002e001', 'hex').copy(b, 23)
    expect(b, 'webp')
  }
  assert.equal(readImageHeader(Buffer.from('ffd8ffe0fffe', 'hex')), null)
})

test('E-04 rejects 2048 px loose and embedded GLB images, including renamed media', async () => {
  const big = png(2048), model = glb(big)
  rejects(await validateCartridgeFiles(cart({}, big)), 'E-04')
  const r = await validateCartridgeFiles([...cart(), { path: 'car.bin', data: model }])
  rejects(r, 'E-04'); assert.equal(r.metrics.glbTriangles, 15); assert.equal(r.metrics.textures.length, 3)
  assert.equal(r.errors[0].path, 'car.bin#images[0]')
  assert.equal(r.metrics.textureVramBytes, [512, 2048, 16].reduce((n, edge) => n + mipmappedBytes(edge, edge), 0))
  assert.throws(() => parseGlb(model.subarray(0, -1)))
})

test('GLB triangle advisory, hard ceiling, unreadable assets and digest block list', async () => {
  const run = (count: number) => validateCartridgeFiles([...cart(), { path: 'test.glb', data: glb(png(8), count) }])
  const r = await run(300000); assert.ok(r.passed); assert.equal(r.warnings[0].pattern, 'triangles')
  rejects(await run(450000), 'E-14')
  rejects(await validateCartridgeFiles(cart({}, Buffer.alloc(4))), 'E-14')
  rejects(await validateCartridgeFiles(cart(), { blockedHashes: [r.metrics.files[1].sha256] }), 'E-14')
})

test('real 41 MiB fixture and other browser demos report only expected failures', async () => {
  const expected = [[], ['E-01'], ['E-04'], ['E-07', 'E-08']]
  for (const [i, f] of createDemoFixtures().entries()) {
    const r = await validateCartridgeFiles(f.files)
    assert.deepEqual(r.errors.map(e => e.code).sort(), expected[i]); assert.equal(r.passed, i === 0)
    if (i === 1) assert.ok(r.metrics.uncompressedBytes > 41 * 1024 ** 2)
  }
})

test('E-02 resident RAM counts mip chains; 1024 px edge alone warns but passes', async () => {
  const tex = png(1024)
  const ok = await validateCartridgeFiles(cart({}, tex)); assert.ok(ok.passed); assert.equal(ok.warnings.length, 1)
  const files = Array.from({ length: 24 }, (_, i) => ({ path: `tex/${i}.png`, data: tex }))
  rejects(await validateCartridgeFiles([...cart(), ...files]), 'E-02')
})

test('inclusive limits; E-03 count, E-05 UTF-8 save, E-06 real single asset', async () => {
  const files: VirtualCartridgeFile[] = [...cart(), ...Array.from({ length: 253 }, (_, i) => ({ path: `${i}.dat`, data: '' }))]
  const boundary = await validateCartridgeFiles(files, { compressedBytes: limits.maxCompressedBytes, saveBytes: limits.maxSaveBytes })
  assert.ok(boundary.passed)
  files.push({ path: 'big.dat', data: new Uint8Array(limits.maxSingleAssetBytes + 1) })
  rejects(await validateCartridgeFiles(files, { saveData: 'é'.repeat(131073) }), 'E-03', 'E-05', 'E-06')
})

test('sandbox E-07/E-08 with file, line, remediation; ignores inert strings and comments', async () => {
  const code = `// eval('ignored')\nconst s = "fetch('https://example.org')"\nfetch('https://evil.com')\neval('x')\nlocalStorage.getItem('x')`
  const r = await validateCartridgeFiles([...cart(), { path: 'main.js', data: code }])
  rejects(r, 'E-07', 'E-08'); assert.equal(r.errors.length, 2); assert.equal(r.warnings.length, 1)
  assert.equal(r.errors.find(e => e.code === 'E-07')?.line, 3)
  assert.ok(r.errors.every(e => e.path === 'main.js' && e.fix && e.pattern))
  const js = `new WebSocket(url); XMLHttpRequest; navigator.sendBeacon(url); import('https://cdn'); new Function(''); document.cookie; window.top; window.parent.location;`
  assert.equal(scanSandbox('code.mjs', js).length, 8)
  assert.equal(scanSandbox('test.ts', '/* eval() */ const url = `abc ${eval(1)}`').length, 1)
  assert.equal(scanSandbox('f.css', `/* url(https://no) */ @import url("http://bad")`).length, 1)
  const html = `<!--<script>eval()</script>--><script src="https://cdn"></script><link href='http://bad'><script>\nwindow.top</script>`
  assert.deepEqual(scanSandbox('i.html', html).map(e => e.line).sort(), [1, 1, 2])
})

test('E-09 invalid JSON, E-10 incompatible range, E-11 absent artwork and E-13 traversal', async () => {
  rejects(await validateCartridgeFiles([{ path: 'cartridge.json', data: '{' }]), 'E-09')
  rejects(await validateCartridgeFiles(cart({ sdkRequired: '1.0.0', artwork: '../art.png' })), 'E-10', 'E-11', 'E-13')
  rejects(await validateCartridgeFiles(cart({ sdk: { min: '0.1.0', maxExclusive: '0.2.0' } })), 'E-10')
  assert.ok(sdkCompatible({ min: '0.2.0-rc.1', maxExclusive: '0.10.0' }))
  for (const path of ['a/../b', '/absolute', 'C:\\a', 'a//b', 'COVER.png', 'a'.repeat(129)]) {
    rejects(await validateCartridgeFiles([...cart(), { path, data: '' }]), 'E-13')
  }
})

test('deterministic ZIP round trip, CRC and SHA-256 tamper rejection; never pack stale bytes', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'md01-v-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  for (const file of cart()) await writeFile(join(dir, file.path), file.data)
  const out = join(dir, 'out.mcart'), a = await packMcart(dir, out), b = await packMcart(dir, out)
  assert.equal(a.sha256, b.sha256); assert.ok(b.report.passed)
  const bytes = await readFile(out), files = await readZip(new Blob([Uint8Array.from(bytes)]))
  assert.equal(files.length, 4); assert.ok((await validateArchive(bytes)).passed)
  assert.equal((await validateDirectory(out, { compressedBytes: 1 })).metrics.compressedBytes, bytes.length)
  bytes[14] ^= 1; rejects(await validateArchive(bytes), 'E-12')
  const m = await generateManifest(dir); await writeManifest(dir, m)
  assert.ok((await validateDirectory(dir)).passed)
  m.assets[0].sha256 = '0'.repeat(64); await writeManifest(dir, m)
  rejects(await validateDirectory(dir), 'E-12')
  await assert.rejects(packMcart(dir, out), /E-12/)
  assert.equal(await sha256(await readFile(out)), b.sha256)
})

test('ZIP overhead alone crosses 32 MiB: refuse the final archive without writing it', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'md01-boundary-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const files = cart({}, png(8))
  for (const file of files) await writeFile(join(dir, file.path), file.data)
  const used = files.reduce((total, file) => total + file.data.length, 0)
  await writeFile(join(dir, 'bank1.bin'), randomBytes(limits.maxSingleAssetBytes))
  await writeFile(join(dir, 'bank2.bin'), randomBytes(limits.maxSingleAssetBytes - used))
  const raw = await validateDirectory(dir)
  assert.ok(raw.passed); assert.equal(raw.metrics.compressedBytes, limits.maxCompressedBytes)
  const out = join(dir, 'overflow.mcart')
  await assert.rejects(packMcart(dir, out), /E-01/)
  await assert.rejects(readFile(out), { code: 'ENOENT' })
})
