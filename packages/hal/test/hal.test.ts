import test from 'node:test'
import assert from 'node:assert/strict'
import {
  MD01_SDK_VERSION,
  MD01_LIMITS,
  MD01_ERROR_CODES,
  MD01_TRC_RULES,
  estimateTextureVramBytes,
  applyDeadzone,
  radialDeadzone,
  createInputManager,
  createMCardPort,
  createMemoryStorage,
  createTypedMCard,
  HardwareWatchdog,
} from '../src/index.ts'

test('silicon constants and diagnostic catalog are immutable and sequential', () => {
  assert.equal(MD01_SDK_VERSION, '0.2.0')
  assert.deepEqual(MD01_LIMITS, {
    displayWidth: 640,
    displayHeight: 480,
    targetFps: 60,
    minFpsFloor: 30,
    maxDeltaSeconds: 0.05,
    maxCompressedBytes: 33554432,
    maxResidentBytes: 134217728,
    maxSingleAssetBytes: 16777216,
    maxAssetCount: 256,
    recommendedTextureEdge: 512,
    maxTextureEdge: 1024,
    maxSaveBytes: 262144,
    targetTrianglesPerFrame: 100000,
    hardTrianglesCeiling: 150000,
    maxPathLength: 128,
  })
  assert.ok(Object.isFrozen(MD01_LIMITS))
  assert.deepEqual(
    Object.keys(MD01_ERROR_CODES),
    Array.from({ length: 14 }, (_, i) => `E-${String(i + 1).padStart(2, '0')}`),
  )
  for (const code of Object.values(MD01_ERROR_CODES))
    assert.ok(Object.isFrozen(code) && code.summary && code.remedy && code.severity === 'error')
  assert.deepEqual(
    MD01_TRC_RULES.map((r) => r.id),
    Array.from({ length: 24 }, (_, i) => `TRC-${String(i + 1).padStart(3, '0')}`),
  )
})
test('RGBA8 mip levels handle square, narrow and non-power-of-two textures', () => {
  assert.equal(estimateTextureVramBytes(512, 512, false), 1048576)
  assert.equal(estimateTextureVramBytes(512, 512), 1398100)
  assert.equal(estimateTextureVramBytes(1, 8), 60)
  assert.equal(estimateTextureVramBytes(5, 3), 72)
  assert.throws(() => estimateTextureVramBytes(0, 2), RangeError)
})
test('deadzone rescales magnitude without changing stick direction', () => {
  assert.equal(applyDeadzone(-0.13), 0)
  assert.equal(applyDeadzone(2), 1)
  assert.deepEqual(radialDeadzone(0.09, 0.09), [0, 0])
  const [x, y] = radialDeadzone(0.3, 0.4)
  assert.ok(Math.abs(Math.hypot(x, y) - 0.37 / 0.87) < 1e-12)
  assert.ok(Math.abs(x / y - 0.75) < 1e-12)
})
test('touch taps latch across frames, previews do not consume, holds do not repeat', () => {
  const input = createInputManager(undefined, () => null)
  for (const key of ['menu', 'camera'] as const) {
    input.setVirtualControl(key, true)
    input.setVirtualControl(key, false)
  }
  assert.equal(input.sample(false).cameraToggle, true)
  const tap = input.sample()
  assert.ok(tap.pausePressed && tap.cameraToggle && !tap.buttons.c)
  assert.ok(!input.sample().pausePressed)
  input.setVirtualControl('camera', true)
  assert.ok(input.sample().cameraToggle)
  assert.ok(!input.sample().cameraToggle)
  input.setVirtualControl('camera', false)
  input.setVirtualControl('camera', true)
  assert.ok(input.sample().cameraToggle)
  input.dispose()
  assert.equal(input.sample().buttons.c, false)
})
test('standard pad supplies raw diagnostics and independent menu and camera edges', () => {
  const buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0, touched: false }))
  buttons[9].pressed = buttons[3].pressed = true
  buttons[7].value = 1
  const input = createInputManager(
    undefined,
    () => ({ id: 'Pad', axes: [0.07, 0], buttons }) as unknown as Gamepad,
  )
  const s = input.sample()
  assert.equal(s.rawAxes[0], 0.07)
  assert.equal(s.steer, 0)
  assert.equal(s.throttle, 1)
  assert.ok(s.cameraToggle && s.pausePressed)
  assert.ok(!input.sample().pausePressed)
  buttons[3].pressed = false
  input.sample()
  buttons[3].pressed = true
  assert.ok(input.sample().cameraToggle)
  input.dispose()
})
test('UTF-8 boundary is inclusive; overflow never replaces a valid save or another slot', () => {
  const storage = createMemoryStorage(),
    a = createMCardPort('a', storage),
    b = createMCardPort('b', storage)
  const full = '🚀'.repeat(65536)
  a.write(full)
  assert.equal(b.read(), null)
  assert.deepEqual(a.tryWrite(full + 'é'), { ok: false, code: 'E-05', bytes: 262146, maxBytes: 262144 })
  assert.throws(() => a.write(full + '!'), { code: 'E-05' })
  assert.equal(createMCardPort('a', storage).read(), full)
})
test('typed saves recover corrupt payloads and migrate without rewriting future schemas', () => {
  const port = createMCardPort('pilot', createMemoryStorage())
  const card = createTypedMCard(port, {
    schema: 2,
    fallback: { best: 0 },
    validate: (v) => !!v && typeof v === 'object' && 'best' in v && typeof v.best === 'number',
    migrate: (value, from, to) => {
      assert.equal(from, 1)
      assert.equal(to, 2)
      return { best: Number(value) }
    },
  })
  for (const invalid of ['bad json', 'null', '{"schema":2,"data":true}', '{"schema":3,"data":{"best":9}}']) {
    port.write(invalid)
    card.read().best = 1
    assert.equal(card.read().best, 0)
    assert.equal(port.read(), invalid)
  }
  port.write('{"schema":1,"data":7}')
  assert.deepEqual(card.read(), { best: 7 })
  card.write(card.read())
  assert.equal(JSON.parse(port.read()!).schema, 2)
})
test('typed limit includes the JSON envelope even on an unguarded host', () => {
  let writes = 0
  const card = createTypedMCard(
    {
      read: () => null,
      write: () => {
        writes++
      },
    },
    { schema: 1, fallback: '', validate: (v) => typeof v === 'string' },
  )
  const result = card.tryWrite('a'.repeat(262144))
  assert.ok(!result.ok && result.code === 'E-05' && result.bytes > 262144)
  assert.equal(writes, 0)
})
test('watchdog distinguishes target, ceiling and texture faults', () => {
  const w = new HardwareWatchdog()
  for (const [triangles, level] of [
    [100000, undefined],
    [100001, 'warning'],
    [150000, 'warning'],
    [150001, 'fault'],
  ] as const) {
    const frame = w.recordFrame(1 / 60, { triangles, calls: 7, geometries: 4, textures: 3 })
    assert.equal(frame.violations[0]?.severity, level)
    assert.equal(frame.activeGpuObjects, 7)
  }
  assert.match(w.telemetry(), /7 calls.*FAULT:triangles/)
  assert.equal(w.recordFrame(0.01, { textureVramBytes: 134217729 }).violations[0].severity, 'fault')
})
test('rolling FPS warns on sustained slowdown, then recovers', () => {
  const w = new HardwareWatchdog()
  assert.equal(w.recordFrame(0.05).violations.length, 0)
  for (let i = 0; i < 22; i++) w.recordFrame(0.05)
  assert.equal(w.snapshot().violations[0].metric, 'fps')
  assert.ok(Math.abs(w.snapshot().frameTimeMs - 50) < 1e-8)
  for (let i = 0; i < 60; i++) w.recordFrame(1 / 60)
  assert.equal(w.snapshot().violations.length, 0)
  assert.equal(Math.round(w.snapshot().fps), 60)
})

test('keyboard latches short taps and releases all listeners on disposal', () => {
  const events = new EventTarget()
  Object.defineProperty(globalThis, 'window', { configurable: true, value: events })
  const input = createInputManager(() => true, () => null)
  function send(code: string, type = 'keydown') {
    return events.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { code }))
  }
  try {
    for (const code of ['KeyC', 'Escape']) {
      assert.equal(send(code), false)
      send(code, 'keyup')
    }
    for (const code of ['KeyW', 'ArrowLeft', 'Space', 'ShiftRight', 'KeyX']) send(code)
    const tap = input.sample()
    assert.ok(tap.cameraToggle && tap.pausePressed && tap.boost && tap.drift && tap.buttons.d)
    assert.equal(tap.steer, -1)
    assert.equal(tap.throttle, 1)
    events.dispatchEvent(new Event('blur'))
    assert.equal(input.sample().steer, 0)
    input.dispose()
    assert.equal(send('KeyM'), true)
    assert.equal(input.sample().pausePressed, false)
  } finally {
    input.dispose()
    Reflect.deleteProperty(globalThis, 'window')
  }
})
