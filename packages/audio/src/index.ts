// One context per console. The shell and each cartridge have independent voice banks.
const noiseBuffers = new WeakMap<AudioContext, AudioBuffer>()
function noiseBuffer(ctx: AudioContext) {
  let buffer = noiseBuffers.get(ctx)
  if (!buffer) {
    buffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate)
    const samples = buffer.getChannelData(0)
    for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1
    noiseBuffers.set(ctx, buffer)
  }
  return buffer
}
const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12)
export type Wave = OscillatorType | 'noise'
export class VoiceBank {
  readonly bus: GainNode
  private sources = new Map<AudioScheduledSourceNode, AudioNode[]>()
  private disposed = false
  private shared = new Set<AudioNode>()
  readonly ctx: AudioContext
  constructor(ctx: AudioContext) {
    this.ctx = ctx
    this.bus = ctx.createGain()
    this.bus.gain.value = 0.65
    this.bus.connect(ctx.destination)
  }
  /** Shared routing nodes live as long as the continuous sources. */
  own(...nodes: AudioNode[]) {
    for (const node of nodes) this.shared.add(node)
  }
  start(source: AudioScheduledSourceNode, time: number, life?: number, ...outputs: AudioNode[]) {
    if (this.disposed) throw new Error('VoiceBank disposed')
    this.sources.set(source, outputs)
    source.onended = () => {
      source.onended = null
      source.disconnect()
      for (const node of outputs) node.disconnect()
      this.sources.delete(source)
    }
    source.start(time)
    if (life) source.stop(time + life + 0.01)
  }
  stop() {
    for (const [source, outputs] of this.sources) {
      for (const node of outputs) node.disconnect()
      source.stop()
      source.disconnect()
      source.onended = null
    }
    this.sources.clear()
    for (const node of this.shared) node.disconnect()
    this.shared.clear()
  }
  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.stop()
    this.bus.disconnect()
  }
  // Noise uses the same envelope and sweep as a tone, applied to band centre.
  note(
    wave: Wave,
    pitch: number,
    time: number,
    life: number,
    level: number,
    end = pitch,
    attack = 0.003,
    fm = 0,
  ) {
    const ctx = this.ctx,
      amp = ctx.createGain()
    amp.gain.setValueAtTime(0, time)
    amp.gain.linearRampToValueAtTime(level, time + attack)
    amp.gain.exponentialRampToValueAtTime(0.0001, time + life)
    amp.connect(this.bus)
    let frequency: AudioParam
    if (wave === 'noise') {
      const src = ctx.createBufferSource(),
        filter = ctx.createBiquadFilter()
      src.buffer = noiseBuffer(ctx)
      src.loop = true
      filter.type = 'bandpass'
      filter.Q.value = 1.4
      src.connect(filter).connect(amp)
      frequency = filter.frequency
      this.start(src, time, life, amp, filter)
    } else {
      const src = ctx.createOscillator()
      src.type = wave
      frequency = src.frequency
      if (fm) {
        const mod = ctx.createOscillator(),
          index = ctx.createGain()
        mod.frequency.value = pitch * 2
        index.gain.setValueAtTime(pitch * fm, time)
        index.gain.exponentialRampToValueAtTime(0.1, time + life * 0.6)
        mod.connect(index).connect(frequency)
        this.start(mod, time, life, index)
      }
      src.connect(amp)
      this.start(src, time, life, amp)
    }
    frequency.setValueAtTime(pitch, time)
    frequency.exponentialRampToValueAtTime(end, time + life)
  }
  chord(notes: readonly number[], time: number, spacing: number, level: number, life: number) {
    notes.forEach((key, i) => {
      const t = time + spacing * i,
        f = hz(key)
      this.note('sine', f, t, life, level, f, 0.012, 1.7)
      this.note('triangle', f * 1.005, t, life * 1.3, level * 0.52, f, life * 0.16)
    })
  }
}

function click(v: VoiceBank, t: number, pitch: number) {
  v.note('noise', pitch * 6, t, 0.044, 0.46, pitch * 2)
  v.note('triangle', pitch, t, 0.061, 0.24, pitch / 2)
  v.note('sine', pitch * 2.2, t + 0.012, 0.035, 0.09)
}
export class HardwareFoley {
  readonly bank: VoiceBank
  constructor(bank: VoiceBank) {
    this.bank = bank
  }
  click() {
    const v = this.bank
    click(v, v.ctx.currentTime, 670)
  }
  insert() {
    const v = this.bank
    const t = v.ctx.currentTime
    click(v, t, 420)
    v.note('noise', 3200, t, 0.17, 0.32, 540, 0.06)
    click(v, t + 0.112, 260)
    v.note('sine', 145, t + 0.114, 0.2, 0.6, 45)
    v.note('triangle', 1330, t + 0.15, 0.12, 0.09, 880)
  }
  eject() {
    const v = this.bank
    const t = v.ctx.currentTime
    click(v, t, 330)
    v.note('triangle', 300, t + 0.02, 0.18, 0.15, 1110, 0.025, 1)
    v.note('noise', 670, t, 0.19, 0.32, 4500)
    click(v, t + 0.13, 770)
  }
  bootChime() {
    const v = this.bank
    const t = v.ctx.currentTime
    v.chord([50, 57, 64, 73], t, 0.115, 0.25, 2.6)
    v.chord([62, 69, 76, 85], t + 0.33, 0.115, 0.065, 2)
  }
}
function motor(v: VoiceBank, jet: boolean) {
  const ctx = v.ctx,
    filter = ctx.createBiquadFilter(),
    volume = ctx.createGain()
  filter.type = 'lowpass'
  filter.Q.value = 2.1
  volume.gain.value = 0
  filter.connect(volume).connect(v.bus)
  v.own(filter, volume)
  const tones = (['sawtooth', 'triangle'] as const).map((type) => {
    const tone = ctx.createOscillator()
    tone.type = type
    tone.connect(filter)
    v.start(tone, ctx.currentTime)
    return tone
  })
  function wind(freq: number, q: number) {
    const noise = ctx.createBufferSource(),
      band = ctx.createBiquadFilter(),
      gain = ctx.createGain()
    noise.buffer = noiseBuffer(ctx)
    noise.loop = true
    band.type = 'bandpass'
    band.frequency.value = freq
    band.Q.value = q
    gain.gain.value = 0
    noise.connect(band).connect(gain).connect(v.bus)
    v.start(noise, ctx.currentTime, undefined, band, gain)
    return { gain: gain.gain, freq: band.frequency }
  }
  const tire = wind(1600, 11),
    rush = wind(340, 0.65)
  return (rpm: number, boost: boolean, slip: number) => {
    const set = (p: AudioParam, value: number) => p.setTargetAtTime(value, ctx.currentTime, 0.055)
    const f = jet ? 92 + 118 * rpm : 39 + 111 * rpm
    set(tones[0].frequency, f)
    set(tones[1].frequency, f * (jet ? 3.01 : 1.018))
    set(volume.gain, jet ? 0.066 : 0.09 + rpm * 0.046)
    set(filter.frequency, 220 + rpm * 750 + (boost ? 1100 : 0))
    set(tire.gain, slip * 0.45)
    set(tire.freq, 1100 + rpm * 700 + Math.sin(ctx.currentTime * 41) * 85)
    set(rush.gain, (boost ? 0.39 : 0) + rpm * (jet ? 0.19 : 0.055))
    set(rush.freq, boost ? 880 : 350)
  }
}
export class MotorSynth {
  private readonly drive: ReturnType<typeof motor>
  constructor(bank: VoiceBank, kind: 'car' | 'jet' = 'car') {
    this.drive = motor(bank, kind === 'jet')
  }
  /** Normalized RPM and tire slip. Sources belong to the bank. */
  update(rpm: number, boost: boolean, slip = 0) {
    this.drive(Math.max(0, Math.min(1, rpm)), boost, Math.min(1, Math.abs(slip)))
  }
}

/** One bar of sixteenth notes: MIDI keys, chords or rests. */
export type Bar = readonly (number | readonly number[] | null)[]
export interface SequenceOptions {
  bpm?: number
  bars: readonly Bar[]
  lookAhead?: number
}
export class StepSequencer {
  private step = 0
  private next = 0
  readonly bank: VoiceBank
  readonly bars: readonly Bar[]
  readonly tick: number
  readonly lookAhead: number
  constructor(bank: VoiceBank, { bpm = 132, bars, lookAhead = 0.13 }: SequenceOptions) {
    if (!(bpm > 0 && bpm <= 1000 && lookAhead > 0 && lookAhead <= 2 && bars.length))
      throw new RangeError('Invalid score')
    this.bank = bank
    this.bars = bars
    this.tick = 15 / bpm
    this.lookAhead = lookAhead
  }
  update() {
    const now = this.bank.ctx.currentTime
    // Skip missed deadlines on tab wake; never emit a burst of stale notes.
    this.next = Math.max(now, this.next)
    while (this.next < now + this.lookAhead) {
      const bar = this.bars[Math.floor(this.step / 16) % this.bars.length]
      const key = bar[this.step % 16]
      if (typeof key === 'number') this.bank.note('triangle', hz(key), this.next, this.tick * 1.6, 0.15)
      else if (key) this.bank.chord(key, this.next, 0.009, 0.09, this.tick * 3)
      this.step++
      this.next += this.tick
    }
  }
  reset() {
    this.step = this.next = 0
  }
}

export interface SoundOptions {
  motor?: 'car' | 'jet'
  score?: SequenceOptions
}
/** Shares, but never closes or suspends, the host's AudioContext. */
export class SoundEngine {
  private ctx: AudioContext | null
  private options: SoundOptions
  private voices?: VoiceBank
  private motor?: MotorSynth
  private score?: StepSequencer
  private paused = false
  private muted = false
  constructor(ctx: AudioContext | null, options: SoundOptions = {}) {
    this.ctx = ctx
    this.options = options
  }
  private bank() {
    if (!this.ctx || this.ctx.state !== 'running' || this.paused || this.muted) return
    return (this.voices ??= new VoiceBank(this.ctx))
  }
  update(rpm = 0, boost = false, slip = 0) {
    const bank = this.bank()
    if (!bank) return
    if (this.options.motor) {
      this.motor ??= new MotorSynth(bank, this.options.motor)
      this.motor.update(rpm, boost, slip)
    }
    if (this.options.score) {
      this.score ??= new StepSequencer(bank, this.options.score)
      this.score.update()
    }
  }
  beep(frequency: number) {
    const v = this.bank()
    if (v) v.note('sine', frequency, v.ctx.currentTime, 0.32, 0.3, frequency, 0.005, 0.8)
  }
  chime(notes: readonly number[] = [62, 66, 69, 73, 76]) {
    const v = this.bank()
    if (v) v.chord(notes, v.ctx.currentTime, 0.061, 0.17, 0.73)
  }
  setPaused(value: boolean) {
    this.paused = value
    if (value) this.stop()
  }
  setMuted(value: boolean) {
    this.muted = value
    if (value) this.stop()
  }
  stop() {
    this.voices?.dispose()
    this.voices = this.motor = this.score = undefined
  }
  dispose() {
    this.stop()
    this.ctx = null
  }
}
