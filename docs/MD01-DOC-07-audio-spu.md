---
docId: MD01-DOC-07
slug: audio
section: Core SDK & Engines
order: 8
title: SPU Sound Synthesizer & Audio (@mdeck/audio)
summary: Program SoundEngine, schedule short effects and stop every cartridge voice without closing the console mixer.
---

## 1. Signal routing

**MD-01 · SDK 0.2.0.** The sound processing unit (SPU) is a software synthesizer on the shared Web Audio clock. Use `host.audioContext`. A null context is a legal silent configuration, not a mount failure. The OS unlocks the device following a user gesture. Do not create or close a substitute console context.

```text
 console foley -> shell bank ----------------------------------> destination
 score -> oscillator / filtered noise -> envelope -+-> game bus -> destination
 motor -> tones + slip + rush --------------------+
```

The reference synthesizer uses a per-context two-second mono noise buffer. Tone voices use oscillators; optional frequency modulation runs at twice the carrier's initial frequency. Noise sweeps use a band-pass center frequency. Each voice bank has a gain bus initialized to 0.65. No fixed hardware voice count is exposed. Limit overlapping events in game logic.

## 2. Cartridge calls

Use the public `SoundEngine` class. The built-in console games use a separate `ArcadeAudio` adapter with named scores and `drive`; those are **not** the SDK calling convention.

| `SoundEngine` call | Effect |
| --- | --- |
| `new SoundEngine(ctx, options = {})` | `ctx: AudioContext` or `null`. Options select a `motor` (`'car'` or `'jet'`) and/or a `score`. |
| `update(rpm = 0, boost = false, slip = 0)` | Advance motor and sequencer once per active update. Supply normalized rpm and slip. |
| `beep(frequency: number)` | Trigger a 0.32 s FM sine effect. Supply positive Hz, not a MIDI key. |
| `chime(notes?: readonly number[])` | Trigger a staggered chord; default MIDI keys 62, 66, 69, 73, 76. |
| `setPaused(value: boolean)` | `true` stops the bank. Future notes wait for resume. |
| `setMuted(value: boolean)` | `true` stops the bank independently of pause. |
| `stop()` | Dispose game voices and discard motor and sequencer. Next active update rebuilds them. |
| `dispose()` | Stop and drop the context reference. Do not reuse the disposed engine. |

The engine only sounds with a running context and both gates open. `StepSequencer` schedules ahead using `AudioContext.currentTime` (default 0.13 s, maximum 2 s). A sixteenth note lasts `15 / bpm` seconds, with a default tempo of 132 BPM. Supply at least one 16-step bar. Each step holds a MIDI key, a chord array or `null` for rest. Rebuilding the sequencer starts at step zero.

## 3. Game-side wiring

```ts
import { SoundEngine } from '@mdeck/audio'
import type { MDeckGameHost } from '@mdeck/hal'

function makeSound(host: MDeckGameHost) {
  const bank = new SoundEngine(host.audioContext, {
    motor: 'car',
    score: { bpm: 120, bars: [[
      48, null, 55, null, [60, 64, 67], null, null, 55,
      50, null, 57, null, [62, 65, 69], null, 57, null,
    ]] },
  })
  bank.setMuted(host.isMuted())
  return {
    update(speed: number, boost: boolean, slip: number) {
      bank.update(speed / 90, boost, slip)
    },
    gateCleared(last: boolean) { bank.chime(last ? [60, 64, 67, 72] : [72, 79]) },
    setPaused(value: boolean) { bank.setPaused(value) },
    setMuted(value: boolean) { bank.setMuted(value) },
    dispose() { bank.dispose() },
  }
}
```

Create the adapter inside `mount`. Call `gateCleared` on a transition, not every frame that the player occupies a gate. Forward the [HAL setters](https://mdeck.games/docs/hal) even if `update` has stopped. Stopping calls to `update` alone does not stop an existing continuous oscillator.

For direct programming, `VoiceBank.note(wave, pitch, time, life, level, end = pitch, attack = 0.003, fm = 0)` uses Hz and seconds. `time` is an absolute audio-clock time. Use a positive pitch and end frequency for exponential ramps. `MotorSynth` and `StepSequencer` share a caller-provided `VoiceBank`; when managing these directly, dispose that bank yourself.

### Background room play

A paused [MD-Link](https://mdeck.games/docs/multiplayer) game can still belong to a live room. Never start a voice directly in a peer callback. Gate cues on the current round, pause and mute flags in the active simulation. Drop stale cues across background suspension. On return, resume from the current mix, not a queue of missed events. Unsubscribe before disconnecting owned audio nodes.

## 4. Test sequence

| Operation | Required observation |
| --- | --- |
| Boot with `audioContext: null` | Play and score normally; supply visual feedback. |
| Mute, pause, unmute while paused | No game voice until resume. |
| Pause, mute, resume while muted | No game voice until unmute. |
| Eject during a chord, then boot again | No trailing notes or doubled motor. System foley still functions. |

For custom synthesis, schedule envelopes on the audio clock, track every source, stop it and disconnect its nodes on teardown. Do not stream from remote URLs. Include bundled recordings in the [hardware ledger](https://mdeck.games/docs/hardware); check decoded buffer memory separately.
