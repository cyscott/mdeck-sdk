---
docId: MD01-DOC-13
slug: makebelieve
section: Tooling & AI Workflow
order: 15
title: Makebelieve Studio (Optional)
summary: Iterate on scenes and art visually, export portable assets, and test the resulting cartridge with the standard MD-01 tools.
---

## 1. Option C — Install Makebelieve

**MD-01 · SDK 0.2.0.** Install the optional visual studio from [makebelieve.land](https://makebelieve.land). Use it for AI-assisted art, scene layout and cartridge export. No part of the HAL, validator or publishing policy requires it. The [prompt and MCP paths](https://mdeck.games/docs) produce the same release format.

```text
 playable graybox -> art brief -> one scene revision -> portable export
        ^                                                   |
        +------- compare timing, silhouette and budget <----+
                                                            |
                                          validated build -> .mcart
```

Maintain a playable code project outside the studio. Keep a known-good revision, one fixed test camera and an asset list. A studio preview is evidence of composition, not evidence of console timing or compatibility.

## 2. Establish the control scene

For a flight course, build one gate and a reset point with [Horizon](https://mdeck.games/docs/engines). Fly the approach with the sun behind the gate and again at a shallow angle. Record clearance, approach speed and the first frame on which the opening is recognizable. Freeze the collision shape before adding art.

Use a constrained scene brief, for example:

```text
Create an original harbour time-trial gate for MDECK 01, SDK 0.2.0.
One orange arch with two asymmetrical painted route markers. Preserve
its open center and the existing pivot and scale. Readable at 640 x 480
against bright sky and dark water. Use vertex color and one 512 x 512
RGBA map. Keep the visible gate under 1,200 triangles. No text baked
into the arch, remote resources, or changes to collision or controls.
Return a self-contained GLB and a list of image dimensions and rights.
```

The 1,200-triangle allocation is a **project choice**. At twelve visible gates that leaves 85,600 triangles of the 100,000 target for everything else. Sharing one mesh reduces storage, not the number of triangles drawn per instance.

## 3. Export checks

| Export | Inspect before accepting |
| --- | --- |
| Model | Scale, axes, pivot, winding, all embedded images and the final uncompressed file size. |
| Texture | Alpha edges, UV seams, downsampled detail and mip cost. Prefer 512 × 512; reject any edge over 1024 px. |
| Scene | Separate game rules from render objects. Bundle all dependencies; remove editor links and live asset URLs. |
| Cover | Supply a real local file, list its exact path in `cartridge.json` and retain rights information. |
| Package | Verify the final `.mcart` with the same [CLI](https://mdeck.games/docs/packaging) used by code-only projects. |

Inspect the exported files rather than assuming the export passed. For an assets-only workflow, export into the code project, build the runtime entry and pack its staging directory. Keep authoring masters, prompts and license evidence outside that directory unless they must ship.

```ts
// Offline planning check. The validator must still inspect the exported bytes.
import { estimateTextureVramBytes } from '@mdeck/hal'
const sharedGateMap = estimateTextureVramBytes(512, 512)
const twelveSeparateMaps = sharedGateMap * 12
```

### Port a Rooms scene

Do not export `makebelieve-net.js` into an `.mcart`. The web client initiates a connection and can negotiate peer transports, which violate E-07 and the cartridge CSP. Keep the gameplay logic and replace the client boundary with [MD-Link](https://mdeck.games/docs/multiplayer). Declare `multiplayer` and keep the first round playable offline.

| Web scene | Cartridge equivalent |
| --- | --- |
| `connectRoom(...)` | Read `const room = host.net` during `mount`. No URL, credentials, auto-join or peer transport setup. The player uses Link Play. |
| `room.sendState(d)` | `room.sendState(d)` for compact object samples. |
| `room.sendEvent(name, d, opts)` | Same call with only `to` and `echo` options. |
| `room.setRoomState(k, v, opts)` | Same call with `hostOnly`; `null` deletes a key. |
| Roster and callbacks | `room.peers` is a remote-only array. Keep the `state`, `event`, `roomState` and `hostChange` argument order. `welcome` delivers one sanitized snapshot, not a raw packet and client. Reconcile on each welcome. |
| `sendFast`, signaling or peer channels | No direct equivalent. Send transient motion with `sendState`. |
| Disconnect | Call the returned unsubscribes in `dispose`. The console owns leave and reconnect. |

## 4. Accept or revert

1. Compare the same approach at the same speed in CRT and HD. If the opening loses contrast, adjust value and silhouette before increasing resolution.
2. Check [frame counters](https://mdeck.games/docs/graphics) at maximum visibility. Replace the new asset with the old one once to isolate any regression.
3. Mute, pause, restart and eject during scene preparation. Reject late callbacks, missing audio stops or growing GPU object counts.
4. Run the [TRC](https://mdeck.games/docs/trc) against the exported bytes. Keep the release digest with the accepted source revision. Review [rating and rights](https://mdeck.games/docs/publishing) before distribution.

## 5. Publish directly from Makebelieve Studio

1. Open **Share & Sync → MDeck 01** in Makebelieve Studio and connect your [mdeck.games creator account](https://mdeck.games/login). If the tab is unavailable in your version, export the `.mcart` and use [Creator Studio](https://mdeck.games/studio) instead.
2. Choose a new game or the existing game you are updating. Check the Game Box artwork, translucent cartridge shell preset, description and controls. Preserve the game ID, increment the version and choose a fresh release ID.
3. Drag your exported `.mcart` onto the [3D MDeck 01 console](https://mdeck.games/play) for a local playtest. Confirm the build you are about to share is the one you tested. Review rights and ratings before submitting from the MDeck 01 tab.
4. Review the [MDeck Seal of Quality](https://mdeck.games/docs/publishing#mdeck-seal-of-quality) results: static TRC and silicon limits, automated headless boot/input/FPS/screenshots and multimodal content safety. Use Creator Studio for release history and play/download analytics.
