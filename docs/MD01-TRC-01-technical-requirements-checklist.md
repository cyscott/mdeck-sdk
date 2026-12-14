---
docId: MD01-TRC-01
slug: trc
section: Hardware & Architecture
order: 3
title: Technical Requirements Checklist (TRC)
summary: Execute the 24 MD-01 acceptance tests and record automated faults, watchdog findings and manual evidence.
---

## 1. Submission control

**MD-01 · SDK 0.2.0.** Run against the exact build proposed for distribution. Record `gameId`, release ID, archive SHA-256, SDK version, host, input devices and tester. A rebuild invalidates the previous evidence for affected rows. The rule identifiers follow `MD01_TRC_RULES` in `@mdeck/hal`.

```text
 build -> automated validator -> runtime watchdog -> manual QA -> policy gate
             |                        |                 |            |
          reject                  profile/repair     hold         block
```

An **Automated Validator** tests files, declared budgets or submission policy. A **Runtime Watchdog** evaluates supplied frame measurements. **Manual QA** covers behavior the package cannot prove. A manual hold is not a fabricated hardware code. An automated pass alone does not certify the game. The validator also checks the static sum of GLB triangles: above 100,000 it warns; above 150,000 it rejects under E-14. This is separate from actual visibility measured per frame.

## 2. Acceptance matrix

| TRC ID | Requirement | Verification Method | Failure Code / Rejection Consequence |
| --- | --- | --- | --- |
| TRC-001 | Keep essential play and HUD legible at 640 × 480 CRT and after HD resize. | Manual QA: toggle in play and while paused; inspect all edges. | Hold for clipping, distortion or unreadable prompts. |
| TRC-002 | Target 60 fps; sustain at least 30 fps. | Runtime Watchdog: record real frame time in the busiest scene. | Sustained low-fps warning; hold for performance correction. |
| TRC-003 | Bound each simulation step to 0 through 0.05 s. | Manual QA: inject a 200 ms stall and log the next update. | Hold for time jump or unbounded integration. |
| TRC-004 | Target 100,000 visible triangles/frame; ceiling 150,000. | Runtime Watchdog: report all active passes at maximum visibility. | Warning above target; profiler fault above ceiling. |
| TRC-005 | Compressed `.mcart` must not exceed 33,554,432 bytes. | Automated Validator: measure the finished archive. | E-01; reject. |
| TRC-006 | Uncompressed assets plus decoded mipmapped RGBA8 must fit 134,217,728 bytes. | Automated Validator: sum file and texture estimates. | E-02; reject. |
| TRC-007 | Ship at most 256 assets. | Automated Validator: count packaged files. | E-03; reject. |
| TRC-008 | Prefer 512 px; neither image dimension may exceed 1024 px. | Automated Validator: inspect loose and GLB-embedded images. | E-04; reject. |
| TRC-009 | Each asset must fit 16,777,216 bytes before archive compression. | Automated Validator: inspect largest individual file. | E-06; reject. |
| TRC-010 | Mount only on supplied canvas and HUD. | Manual QA: inspect surface ownership before and after mount. | Hold; host access also subject to E-08. |
| TRC-011 | Freeze simulation and silence all game voices on pause. | Manual QA: pause during movement and sound; blur, resume and compare. | Hold for drift, skipped time or trailing audio. |
| TRC-012 | Preserve mute across pause, resume and restart. | Manual QA: mute in play, restart, then unmute while paused. | Hold for unintended sound. |
| TRC-013 | Cancel pending loads, timers and listeners on eject. | Manual QA: eject during mount; wait for pending work to settle. | Hold for late callbacks or writes to a new session. |
| TRC-014 | Release GPU, audio and game HUD resources. | Manual QA: repeat boot/eject, compare live counts with baseline. | Hold for retained objects or doubled voices. |
| TRC-015 | Make essential actions available on keyboard, pad and touch. | Manual QA: complete a round with each device alone. | Hold for blocked progression. |
| TRC-016 | Reserve menu for OS; consume camera and action edges once. | Manual QA: hold and release C and Start across multiple frames. | Hold for duplicate toggles or intercepted menu. |
| TRC-017 | Use only the scoped MCard port; handle versions and invalid data. | Manual QA: load old, corrupt, absent and different-schema records. | Hold for loss of compatible progress or cross-slot access. |
| TRC-018 | Fit one serialized record in 262,144 UTF-8 bytes per game and schema. | Automated Validator: check declared bytes. Manual QA: test boundary and one byte over. | E-05; reject overflow, preserve previous record. |
| TRC-019 | No direct cartridge network calls. Only console-brokered [MD-Link](https://mdeck.games/docs/multiplayer) through `host.net`. | Automated Validator: scan delivered code, styles and markup. Manual QA: run under CSP. | E-07; reject or block operation. |
| TRC-020 | No `eval`, `new Function`, host DOM traversal or modification. | Automated Validator: scan final bundle. Manual QA: test inside sandbox. | E-08; reject or block operation. |
| TRC-021 | Valid manifest, compatible SDK range, entry and artwork present. | Automated Validator: parse metadata, compare versions and file paths. | E-09 metadata, E-10 SDK, E-11 files; reject. |
| TRC-022 | Unique canonical relative paths of at most 128 characters. | Automated Validator: check normalization and path segments. | E-13; reject. |
| TRC-023 | Stable order and normalized timestamps; match byte counts and SHA-256 digests. | Automated Validator: verify manifest. Manual QA: compare repeat builds of identical inputs. | E-12 on digest mismatch; hold unstable build. |
| TRC-024 | Comply with distribution policy and release digest blocks. | Automated Validator: apply publisher and block checks. Manual QA: review rights and rating. | E-14 for policy/hash block; withhold distribution. |

### Evidence for linked cartridges

Stage 2 QA must be playable solo from cold boot with `host.net` disconnected. Verify explicit room consent separately. Pause one player while the other moves: local physics and voices stop, then resume from current snapshots without an event burst. Dispose subscriptions and peer caches on eject. Confirm a replacement cartridge inherits no live room. Attach the results to the existing lifecycle rows and TRC-019; E-07 still applies to every shipped file.

## 3. Release record

Record a result and evidence for every row. For failures include the first affected frame, file path or action, observed value and required limit. Rerun the repaired row and adjacent lifecycle tests. Do not round a byte count before comparing it.

```ts
import { MD01_TRC_RULES } from '@mdeck/hal'
const log = MD01_TRC_RULES.map(({ id, summary }) => ({
  id, summary, result: 'untested', evidence: '',
}))
```

See [fault recovery](https://mdeck.games/docs/hardware), [profiling](https://mdeck.games/docs/graphics), [packaging](https://mdeck.games/docs/packaging) and [distribution policy](https://mdeck.games/docs/publishing).
