---
docId: MD01-DOC-09
slug: multiplayer
section: Core SDK & Engines
order: 10
title: MD-Link Multiplayer
summary: Add optional room play through host.net, smooth remote motion and test two cartridges offline without opening the sandbox.
---

## 1. Device boundary

**MD-01 · SDK 0.2.0.** MD-Link is a console peripheral, not a networking library inside cartridges. Boot straight into a playable solo round. The player can add teammates through **Link Play** without waiting for a second copy of the game to start.

```text
 .mcart (opaque origin)         trusted console              room
 +--------------------+        +----------------------+     +------------+
 | game -> host.net   | net:tx | validate, pace, send | --> | Relay      |
 | peers + roomState  | net:rx | project snapshots    | <-- | Rooms v1   |
 +--------------------+        +----------------------+     +------------+
       no sockets       private MessageChannel   ^           or loopback
                                                |
                             player -> Create / Join / Leave
```

Only the console opens the transport. It selects the game namespace and speaks `scenedepot-rooms/1`. The guest keeps `sandbox="allow-scripts"` and no external connections. [E-07](https://mdeck.games/docs/hardware) still rejects a direct socket, external asset or embedded web networking client. There is no cartridge API for server selection, room admission, credentials, signaling or raw packets.

This is **client-hosted, room-relayed** play. The host player can coordinate rounds; the relay does not simulate physics or certify scores. There is no WebRTC path or direct peer IP exchange. The relay still sees connection addresses and gameplay traffic. Do not send personal information, secrets, private saves or telemetry. A room code is an invitation, not authentication.

## 2. Declare the peripheral

Add this top-level member to the existing Format 2 `cartridge.json`. Omit it entirely for a solo release.

```json
{
  "multiplayer": { "maxPlayers": 4, "mode": "coop" }
}
```

| Field | Admission rule |
| --- | --- |
| `multiplayer` | Optional object, exactly the two members shown. No relay URL or room code. |
| `maxPlayers` | Integer 2 through 8 **including self**. A local admission ceiling, not a custom server access list. |
| `mode` | `coop`, `versus`, `party` or `mixed`. A description, not game rules. |
| `gameId` | At most 45 characters. Lowercase ASCII letters and digits in groups separated by single hyphens. `local-` followed by exactly 16 hex digits is reserved. |

[Pack](https://mdeck.games/docs/packaging) carries the block into Format 1 `manifest.json`. If both descriptors ship, identity and capability must agree. Remove the block from source and repack to withdraw it. Older manifests with no block remain solo. A player count on the box is not a capability.

For a published game the console checks the approved release, archive SHA-256 and capability before using `md-<gameId>`. Sideloads use `md-local-` plus the first 16 hex characters of the archive SHA-256. Share the **identical archive** and code; rebuilding can change the namespace. Neither naming convention authenticates individual participants.

## 3. Read the port

`MDeckGameHost.net` is a read-only `MDeckNetPort` even when unavailable. Read properties on the port again for current values. Saved snapshots and their nested objects are immutable. `available` means the peripheral can be used, **not** that a room was joined.

| Property | Meaning |
| --- | --- |
| `available`, `connected` | Booleans. Only a validated welcome sets `connected`. Offline sends return `false`. |
| `status` | `unavailable` (no capability or support), `offline` (idle), `connecting`, `connected` or `reconnecting`. |
| `roomCode` | Selected code or `null`. A code alone is not a connection. |
| `self` | `MDeckNetPeer` or `null`. A peer has `id`, `name` and `state` (object or `null`). Use IDs, not display names. |
| `peers` | Read-only array of **remote** peers only. While connected the player count is `peers.length + 1`. |
| `hostId`, `isHost` | Current coordinator ID or `null`, and whether this client holds the role. Recheck after departures and reconnects. |
| `roomState` | Ephemeral key/value snapshot. Not [MCard](https://mdeck.games/docs/mcard), a lock or a database. |
| `limits` | Effective `maxPlayers`, `maxHz`, `maxMessageBytes`, `maxRoomKeys`. Use the lower negotiated values. |
| `rttMs` | Round-trip estimate in milliseconds, `null` before measurement. Not a clock offset. |

### Write operations

```ts
import type { MDeckNetPort } from '@mdeck/hal'

function signal(net: MDeckNetPort, target: string) {
  if (!net.connected) return
  net.sendState({ x: 42, y: 18, z: 0, ry: 0 })
  net.sendEvent('ready', { round: 2 }, { to: target, echo: true })
  if (net.isHost) net.setRoomState('round', 2, { hostOnly: true })
}
```

| Call | Contract |
| --- | --- |
| `sendState(data)` | `MDeckNetObject` containing the latest complete sample. Faster updates can coalesce; do not encode increments here. |
| `sendEvent(name, data?, options?)` | `MDeckNetValue` defaults to `null`. `to` defaults to `'*'` (broadcast) or takes a peer ID. `echo` defaults to `false`. One-shot events are not replayed. |
| `setRoomState(key, value, options?)` | `MDeckNetValue`; `null` deletes the key. `hostOnly` defaults to `false` and restricts **this write**, not future writes to that name. |

All three return `boolean`. `true` means accepted locally, not delivered or acknowledged. A later rejection can still occur. Avoid retry loops. Read back shared values and check the sender against `hostId` for coordinator messages. Do not treat `hostOnly` as permanent access control.

### Subscriptions

`net.on(type, listener)` returns an unsubscribe function. Register during `mount` and call each unsubscribe in `dispose`. A **late** `welcome` subscriber receives the current connected snapshot asynchronously in a microtask if the same connection and subscription are still active. Initialize from the whole snapshot, not just future joins. A new welcome replaces the previous roster.

| Type | Listener arguments in order |
| --- | --- |
| `welcome`, `status` | `snapshot: MDeckNetSnapshot`. Status includes roster and latency updates; it is not a per-packet stream. |
| `peerJoin` | `peer: MDeckNetPeer` |
| `peerLeave` | `peerId: string` |
| `state` | `peerId`, `data: MDeckNetObject`, `timestampMs` |
| `event` | `peerId`, `name`, `data: MDeckNetValue`, `timestampMs` |
| `roomState` | `key`, `value: MDeckNetValue`, `fromPeerId` |
| `hostChange` | `hostId` (string or `null`), `isHost` (boolean). A departure can promote a remaining peer. |
| `close` | `{ reason, reconnecting }`. Reasons: `left`, `disconnected`, `room-full`, `protocol-error`, `disposed`. |
| `error` | `{ code, message, recoverable }`. Handle the code, not the text. |

`MDeckNetErrorCode` covers `INVALID_PAYLOAD`, `MESSAGE_TOO_LARGE`, `RATE_LIMITED`, `NOT_HOST`, `UNKNOWN_PEER`, `ROOM_FULL`, `ROOM_LIMIT`, `CONNECTION_FAILED`, `CONNECTION_TIMEOUT`, `PROTOCOL_ERROR` and `TRANSPORT_ERROR`. Continue solo during outages. The console handles bounded reconnects; never stall `mount` waiting for one.

## 4. Budget the stream

`MD01_NET_LIMITS` from `@mdeck/hal` gives hard ceilings. Send compact samples well below the byte cap. Count the serialized command and wire envelope, not just the game object.

| Resource | Maximum |
| --- | --- |
| Room / state stream | 8 players, 15 Hz per sender |
| Message | 8,192 UTF-8 bytes including framing fields |
| Events / shared writes | 20 events and 5 room writes per sender per second |
| Room data | 32 ephemeral keys; 48 characters per key or event name |
| Names | Start with an ASCII letter, digit or underscore. Then allow those plus `.`, `:` and `-`. Peer IDs are opaque, up to 96 characters. |
| Value tree | Depth 12, 1,024 nodes, 128 keys per object, 256 elements per array |
| Broker | 65,536 buffered bytes, 384 KiB snapshot, 10 s welcome timeout, 15 s ping interval |

`MDeckNetValue` is plain JSON: finite numbers, strings, booleans, `null`, dense arrays and plain string-keyed objects. No cycles, getters, class instances, `undefined` or prototype keys (`__proto__`, `prototype`, `constructor`). Treat all peer data as untrusted even after structural checks. Validate ranges and game rules, ignore unknown messages and never insert peer text as HTML.

## 5. Smooth motion at display rate

Update the local player immediately. Read the latest validated remote pose in `update`, then draw the smoothed pose in `render`. `interpolatePose(previous, next, alpha = 0.25)` returns a new pose. It blends `x`, `y`, `z` and optional `ry` (shortest yaw arc in radians). A missing previous pose starts at the new sample. Finite alpha is clamped to 0 through 1. This is not collision prediction.

```ts
import { interpolatePose, type MDeckNetPort, type MDeckNetPose } from '@mdeck/hal'

function track(net: MDeckNetPort) {
  const poses = new Map<string, MDeckNetPose>()
  const off = net.on('welcome', () => poses.clear())
  return {
    update(dt: number) {
      for (const id of poses.keys()) {
        if (!net.peers.some(p => p.id === id)) poses.delete(id)
      }
      for (const { id, state } of net.peers) {
        const { x, y } = state ?? {}
        if (typeof x !== 'number' || !(x >= 0 && x <= 640)) continue
        if (typeof y !== 'number' || !(y >= 0 && y <= 480)) continue
        poses.set(id, interpolatePose(poses.get(id), { x, y, z: 0 }, 1 - Math.exp(-18 * dt)))
      }
      return poses
    },
    dispose() { off(); poses.clear() },
  }
}
```

Pause freezes **your** simulation and voices, not everyone else's. A hidden sandbox can miss transient events and receive a fresh snapshot on return. Reconcile from `peers` and `roomState`; do not replay elapsed time or old sound effects. See [input](https://mdeck.games/docs/input), [audio](https://mdeck.games/docs/audio) and [game feel](https://mdeck.games/docs/craft).

## 6. Two-tab bench test

From an installed SDK workspace, build **Signal Garden**. Its `link-coop` template bundles the factory and `interpolatePose`, not the preview page. After installing dependencies, this test needs no internet service.

```sh
npm run build -w templates/link-coop
node packages/cli/bin/mdeck.mjs pack templates/link-coop/stage --out garden.mcart
node packages/cli/bin/mdeck.mjs validate garden.mcart
node packages/cli/bin/mdeck.mjs run garden.mcart --watch
```

1. With the CLI on PATH the last command is `mdeck run garden.mcart --watch`. Use one server. After the BIOS, move and light flowers **before** creating a room.
2. Choose **Create Room** in the devkit. Copy Invite into a second tab on the same computer. The loopback URL ends in `?room=CODE`. Confirm **JOIN ROOM CODE** there. The URL never grants silent consent.
3. Put both tabs in visible windows. Move each ring and look for the other player's marker. Hide one window, resume, then leave the host. Check solo controls, host migration, restart and eject. Stop the server with Ctrl+C.

For a faster trusted preview, `mountDevHarness` takes `cartridge: { id, title, saveSchema, multiplayer }`. Use **MD-Link · Local** in two same-origin tabs with BroadcastChannel and Web Locks. Leave the prompt blank to create; enter that code in the other tab. Coordinator loss can reset preview state. Use the loopback relay for sandbox and migration tests.

### Optional remote test

```sh
mdeck run garden.mcart --net wss://rooms.makebelieve.land
```

For a remote test, both players run the command above with identical copies of the archive. One player chooses **Create Room** and shares the code. The other enters the code and selects **Join Room**. The relay requires internet access. Remote dev tests use the sideload digest namespace, never the published game namespace. Do not put this address in game code. The [MCP runner](https://mdeck.games/docs/mcp) offers loopback only.

## 7. Invite and release checks

The 3D console generates four uppercase letters from `ABCDEFGHJKMNPQRSTUVWXYZ` using Web Crypto. Input is trimmed and uppercased, then must match `^[A-Z0-9]{4,8}$`. Reject punctuation and excess characters; do not truncate. For an eligible release share either route:

```text
https://mdeck.games/play?g=<id>&room=<CODE>
https://mdeck.games/g/<id>?room=<CODE>
```

The invite applies only to the matching verified game. The player must confirm **JOIN ROOM** with the displayed code. Cancel, eject or switch games to discard it. For sideloads share the archive separately, not a store link.

**Stage 2 QA runs offline.** The [Seal of Quality](https://mdeck.games/docs/publishing) playtest supplies a disconnected port. Require no lobby, login, welcome or second player. Record solo boot and disposal separately from linked play, reconnect and invalid-input tests in the [TRC](https://mdeck.games/docs/trc). See the [HAL reference](https://mdeck.games/docs/hal), [agent index](https://mdeck.games/llms.txt) and [starter prompt](https://mdeck.games/sdk/prompt.txt).
