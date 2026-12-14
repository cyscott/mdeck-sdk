---
docId: MD01-DOC-06
slug: input
section: Core SDK & Engines
order: 7
title: MD-PAD 01 Controller & Input
summary: Bind keyboard, pad and virtual controls through one snapshot and distinguish held signals from edges.
---

## 1. Sampling point

**MD-01 · SDK 0.2.0.** Use the second argument to `update(dt, input)`. It is a `Readonly<MDeckInputState>`, not an event stream. Do not mutate nested arrays or `buttons`. The reference adapter selects the first connected gamepad and merges its signals with keyboard and virtual controls. This interface supplies one logical pad, not an array of player slots.

```text
 keyboard codes -----+
 virtual controls ---+-> combine digital states --+-> normalized sample
 first gamepad ------+-> stick dead zone --------+        |
                      -> raw diagnostics                  +-> menu? OS pause
                                                         +-> else update()
```

## 2. Binding matrix

Gamepad numbers are zero-based indices in the reference adapter. Physical labels vary. Virtual names are the console runtime’s `setVirtualControl` arguments; the game does not call that method. The standalone SDK input manager additionally accepts `extra` and `menu`.

| MD-PAD 01 signal | Keyboard | Standard gamepad | Virtual | Game field |
| --- | --- | --- | --- | --- |
| Left / right | A / D or left / right arrows | Axis 0 or D-pad 14 / 15 | `left`, `right` | `steer` (-1 left, +1 right) |
| Up / down | W / S or up / down arrows | Axis 1 or D-pad 12 / 13 | `up`, `down` | `vertical` (-1 up, +1 down) |
| Throttle | W or up | Up or trigger 7 | `up` | `throttle`, 0..1 |
| Brake | S or down | Down or trigger 6 | `down` | `brake`, 0..1 |
| A | Space, Enter, NumpadEnter | 0 (south) | `boost` | `boost`, `buttons.a` held |
| B | Either Shift | 1 (east) | `drift` | `drift`, `buttons.b` held |
| C | C | 3 (north / Y) | `camera` | `cameraToggle` edge; `buttons.c` held |
| D | X | 2 (west / X) | `extra` (SDK harness only) | `buttons.d` held |
| M / system | Escape or M | 9 or 16 | `menu` (SDK harness only) | `pausePressed` edge; `buttons.m` held |

Keyboard **D moves right**. MD-PAD **D is keyboard X**. Do not require D as the only way to progress on touch. The menu is reserved for the OS, which normally consumes `pausePressed` before the game update. Request a menu through `host.requestPause()` instead of binding a second Escape listener.

## 3. Transfer function

For a raw axis `a`, the console reference adapter uses `sign(a) × clamp((abs(a) - 0.13) / 0.87, 0, 1)`. A digital direction overrides the corresponding stick axis. Opposing digital directions cancel, falling back to the stick, not necessarily to zero. The signed axes also drive `buttons.left/right/up/down`.

| Derived field | Calculation |
| --- | --- |
| `throttle` | `Math.max(-vertical, trigger7Value)` |
| `brake` | `Math.max(vertical, trigger6Value)` |

The table uses effective trigger values. The console adapter passes trigger values directly. The SDK `createInputManager` applies `applyDeadzone` to each trigger and `radialDeadzone` to the **length** of the stick vector, preserving direction. Do not apply another dead zone to the supplied snapshot.

Absent triggers read as zero. Both values can be nonzero. For example, up plus an effective half brake yields throttle 1, brake 0.5. Select the braking rule explicitly; never add vertical input to throttle a second time.

## 4. Edge detector

```ts
import type { MDeckInputState } from '@mdeck/hal'

// Construct once per instance, not once per frame.
function makeActions() {
  let wasDown = false, camera = 0
  return (pad: Readonly<MDeckInputState>) => {
    const jump = pad.boost && !wasDown
    wasDown = pad.boost
    if (pad.cameraToggle) camera = (camera + 1) % 3
    const length = Math.max(1, Math.hypot(pad.steer, pad.vertical))
    return { jump, camera, x: pad.steer / length, y: pad.vertical / length }
  }
}
```

Consume a jump once even if one `update` executes several physics substeps. `cameraToggle` is already edge-triggered; testing it as a held state drops taps. Keyboard camera and menu taps can be latched between samples. A level-only action is not guaranteed to capture a sub-frame tap. The reference runtime clears held keyboard and touch states on blur and samples on resume to avoid immediately reopening the menu on held Start.

### Link Play focus

The console owns the [Link Play](https://mdeck.games/docs/multiplayer) menu, room-code focus, confirmation and cancel. Do not install a second keyboard or pad listener. Do not use a held confirm button as a fresh game action on resume. Losing focus does not mean a peer left. A linked tab may stay connected while ticks stop or slow; clear held actions and read the latest roster when play resumes. Test with two visible windows, then hide one.

## 5. PAD CHECK procedure

Inspect `gamepadConnected: boolean`, `gamepadName: string`, `rawAxes: number[]`, `rawButtons: boolean[]` and optional `rawButtonValues?: number[]`. Disconnected input can have empty arrays and no values array. A blocked device API must not prevent keyboard play.

1. Center the stick. A reading of 0.10 must map to zero; 0.565 maps to about 0.5.
2. Hold C across ten samples; observe one camera change. Release and tap again.
3. Hold Start through a pause and resume. Confirm the menu remains closed until a new press.
4. Disconnect the pad and complete the same movement with keys and virtual buttons.

See [HAL control flow](https://mdeck.games/docs/hal) and [TRC](https://mdeck.games/docs/trc).
