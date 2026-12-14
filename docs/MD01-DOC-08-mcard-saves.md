---
docId: MD01-DOC-08
slug: mcard
section: Core SDK & Engines
order: 9
title: Memory Card (MCard) & Save Schemas
summary: Store one bounded UTF-8 record, validate it on load, and migrate compatible data without losing progress.
---

## 1. Device contract

**MD-01 · SDK 0.2.0.** Each `gameId` + `saveSchema` selects one string record, maximum **256 KiB (262,144 UTF-8 bytes)**. E-05 is `MCARD_SAVE_OVERFLOW`. Changing the release version does not allocate another slot. Changing the game identity or schema does.

```text
         gameId + saveSchema (selected by host)
                        |
 mount -> read() -> null / invalid -> safe defaults
                 -> valid ---------> in-memory state
 checkpoint -> serialize -> count bytes -> write or retain old record
```

```ts
export interface MDeckSavePort {
  read(): string | null
  write(value: string): void
}
```

| Condition | Reference guest behavior | Cartridge action |
| --- | --- | --- |
| Missing, unreadable or oversized stored record | `read()` returns `null` | Use defaults. |
| Malformed but bounded string | Supplied as stored | Catch parse errors and validate fields. |
| Oversized write | Ignored; no partial string written | Reduce data before calling. |
| Storage blocked or full | No success receipt | Continue in memory. Never require storage to play. |

The reference OS and SDK development harness both scope guest records by cartridge ID and schema. The harness wraps `createMCardPort`, whose `write` throws a `RangeError` for an oversized record. The console guest port ignores it. Preflight the size in either environment. Use only `host.save`; key construction, browser storage and cross-title access are not cartridge APIs. No cloud synchronization, enumeration, transaction or delete method is implied.

### Device selection

Use `host.save` for a persistent local record such as a best time. Use [MD-Link](https://mdeck.games/docs/multiplayer) `host.net.roomState` for ephemeral shared round data. A room can disappear when the last player leaves. A peer can supply a false score. Do not copy peer objects into a trusted save, broadcast MCard contents or depend on a room for recovery.

## 2. Compatible record upgrade

Reserve an internal revision inside your JSON. The following code reads legacy `{ "score": 7 }` or revision 2 `{ "rev": 2, "best": 7 }` **within the same slot**. It protects an unknown or damaged record against automatic overwrite. A user-confirmed reset can be implemented separately.

```ts
import type { MDeckSavePort } from '@mdeck/hal'

function scoreCard(port: MDeckSavePort) {
  let best = 0, writable = true
  const valid = (v: unknown): v is number =>
    typeof v === 'number' && Number.isSafeInteger(v) && v >= 0
  try {
    const raw = port.read()
    if (raw !== null) {
      const data = JSON.parse(raw)
      if (data?.rev === 2 && valid(data.best)) best = data.best
      else if (data?.rev === undefined && valid(data?.score)) best = data.score
      else writable = false
    }
  } catch { writable = false }
  return {
    best: () => best,
    checkpoint(score: number) {
      if (!valid(score) || score <= best) return
      best = score
      if (!writable) return
      const value = JSON.stringify({ rev: 2, best })
      if (new TextEncoder().encode(value).byteLength > 262144) return
      try { port.write(value) } catch { /* keep the session score */ }
    },
  }
}
```

Checkpoint after a level, record or explicit save. Do not schedule a final asynchronous write in `dispose()`: the [HAL](https://mdeck.games/docs/hal) does not wait for it. Persist state, not textures, replay frames or credentials. A best score read from a client record is not proof of a competitive result.

## 3. Schema release rule

| Proposed change | Action |
| --- | --- |
| New optional setting, same meaning | Keep `saveSchema`; default missing fields. |
| Renamed score or convertible units | Keep `saveSchema`; upgrade by internal revision after validation. |
| Incompatible world layout, no safe conversion | Increment `saveSchema` deliberately and announce a fresh slot. |

A new schema cannot open the previous one through this port. Ship any in-place converter **before** abandoning the old namespace. Keep a fixture for each supported revision.

## 4. SDK helper versus raw port

`@mdeck/hal` also exports `createTypedMCard`. Its `schema` is a revision **inside** the current record. The helper counts the entire `{schema,data}` envelope. Use it instead of the preceding custom JSON format, not over an existing plain record without conversion.

```ts
import { createTypedMCard, type MDeckSavePort } from '@mdeck/hal'

function testCapacity(port: MDeckSavePort) {
  const card = createTypedMCard<string>(port, {
    schema: 1, fallback: '', validate: v => typeof v === 'string',
  })
  const result = card.tryWrite('x'.repeat(262144)) // envelope exceeds limit
  if (!result.ok) return [result.code, result.bytes, result.maxBytes]
  throw new Error('Expected overflow')
}
```

For older envelopes, supply `migrate(data, from, to)` and validate the returned data. Reading does not rewrite the original. The helper's `write` throws `RangeError` on overflow, unlike the reference guest port's silent refusal. `tryWrite` reports the size check, not a guarantee of durable storage. Invalid data or an underlying storage failure can still throw.

## 5. Boundary test

In an isolated test slot, serialize the final string, including keys and quotes. `"é".repeat(131072)` is 262,144 UTF-8 bytes before JSON quoting. Adding one ASCII byte must fail the preflight. Verify that an attempted overflow leaves a known valid record unchanged. Eject, boot the same identity, then boot a different schema and confirm isolation. See [TRC](https://mdeck.games/docs/trc) and [packaging](https://mdeck.games/docs/packaging).
