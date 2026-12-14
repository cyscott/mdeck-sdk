import test from 'node:test'
import assert from 'node:assert/strict'
import { VoiceBank, SoundEngine, HardwareFoley, StepSequencer } from '../src/index.ts'

class Param {
  value = 0
  values: number[] = []
  setValueAtTime(v: number) {
    this.values.push(v)
  }
  exponentialRampToValueAtTime(v: number) {
    this.values.push(v)
  }
  linearRampToValueAtTime(v: number) {
    this.values.push(v)
  }
  setTargetAtTime(v: number) {
    this.values.push(v)
  }
}
class NodeMock {
  gain = new Param()
  frequency = new Param()
  Q = new Param()
  disconnected = false
  onended: (() => void) | null = null
  startAt?: number
  stopAt?: number
  connect(n: NodeMock) {
    return n
  }
  disconnect() {
    this.disconnected = true
  }
  start(t: number) {
    this.startAt = t
  }
  stop(t = 0) {
    this.stopAt = t
  }
}
function context() {
  const nodes: NodeMock[] = []
  function node() {
    const n = new NodeMock()
    nodes.push(n)
    return n
  }
  const mock = {
    currentTime: 5,
    state: 'running',
    destination: new NodeMock(),
    sampleRate: 128,
    createGain: node,
    createBiquadFilter: node,
    createOscillator: node,
    createBufferSource: node,
    createBuffer: () => ({ getChannelData: () => new Float32Array(256) }),
  }
  const sources = () => nodes.filter((n) => n.startAt !== undefined)
  function clean() {
    assert.ok(sources().length > 0)
    assert.ok(sources().every((n) => n.stopAt !== undefined && !n.onended))
    assert.ok(nodes.every((n) => n.disconnected))
  }
  return { ctx: mock as unknown as AudioContext, mock, sources, clean }
}
test('oscillators schedule FM, envelope life and pitched noise, including natural release', () => {
  const { ctx, sources, clean } = context(),
    bank = new VoiceBank(ctx)
  bank.note('sine', 440, 6, 0.2, 0.3, 220, 0.01, 1.5)
  bank.note('noise', 1000, 7, 0.3, 0.2)
  assert.deepEqual(
    sources().map((n) => n.startAt),
    [6, 6, 7],
  )
  assert.deepEqual(sources()[0].frequency.values, [440, 220])
  assert.equal(sources()[0].stopAt, 6.21)
  sources()[0].onended!()
  assert.ok(sources()[0].disconnected)

  bank.dispose()
  clean()
})
test('sixteenth notes use the audio clock without double scheduling or catch-up bursts', () => {
  const { ctx, mock, sources, clean } = context(),
    bank = new VoiceBank(ctx)
  const seq = new StepSequencer(bank, { bpm: 120, bars: [[69, 72, 77]] })
  seq.update()
  seq.update()
  assert.deepEqual(
    sources().map((n) => n.startAt),
    [5, 5.125],
  )
  assert.equal(sources()[0].frequency.values[0], 440)
  mock.currentTime = 15
  seq.update()
  assert.equal(sources()[2].startAt, 15)
  bank.dispose()
  clean()
})
test('all pending shell foley voices disconnect on disposal', () => {
  const { ctx, sources, clean } = context(),
    bank = new VoiceBank(ctx),
    fx = new HardwareFoley(bank)
  fx.click()
  fx.insert()
  fx.eject()
  fx.bootChime()
  assert.ok(sources().some((n) => n.startAt! > ctx.currentTime))
  bank.dispose()
  bank.dispose()
  clean()
})
for (const motor of ['jet', 'car'] as const)
  test(`${motor} silence survives pause/mute ordering and final disposal`, () => {
    const { ctx, sources, clean } = context()
    const engine = new SoundEngine(ctx, { motor, score: { bars: [[[60, 64, 67], 64]] } })
    engine.update(0.9, true, 0.5)
    engine.beep(300)
    engine.chime()
    const count = sources().length
    assert.ok(count > 10)
    engine.setPaused(true)
    clean()
    engine.setMuted(true)
    engine.setPaused(false)
    engine.update()
    engine.chime()
    assert.equal(sources().length, count)
    engine.setMuted(false)
    engine.update()
    assert.ok(sources().length > count)
    engine.setMuted(true)
    clean()
    engine.setMuted(false)
    engine.update()
    engine.dispose()
    clean()
    const done = sources().length
    engine.update()
    engine.beep(440)
    assert.equal(sources().length, done)
  })
