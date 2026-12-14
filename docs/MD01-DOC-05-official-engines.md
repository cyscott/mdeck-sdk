---
docId: MD01-DOC-05
slug: engines
section: Core SDK & Engines
order: 6
title: "Official Engines: Velocity, Horizon & Stage"
summary: Choose a simulation model, connect it to the HAL frame clock, and combine route, flight and scene systems.
---

## 1. Selection by coordinate system

**MD-01 · SDK 0.2.0.** Pick the library that describes where the player can move. The engines provide components, not a second runtime. Each cartridge still implements the [HAL callbacks](https://mdeck.games/docs/hal) and owns the lifetime of its scene and sound.

| Package | Best fit | Primary state | CLI template |
| --- | --- | --- | --- |
| `@mdeck/velocity` | Driving, rail courses | Distance along track and lateral offset | `velocity-racer` |
| `@mdeck/horizon` | Flight, free movement, gate courses | Previous and current world position | `horizon-flight` |
| `@mdeck/stage` | Adventure, dialogue, cinematic scenes; shared 3D rendering | Scene graph, triggers and camera rail | `stage-3d` |
| `@mdeck/hal` | Canvas 2D, WebGL 2, Three.js, Pixi, custom or WASM engine | Defined by the cartridge | `minimal-2d` |

```text
                   update(dt, input)
                           |
    +----------------------+----------------------+
    |                      |                      |
 Velocity             Horizon                 Stage
 distance / offset    flight / gates          triggers / dialogue
    +----------------------+----------------------+
                           v
              scene + camera + HUD -> render()
```

Use a single compatible copy of Three.js for the 3D engines. The snippets below are factory-local subsystems; construct one set per game. They do not start a frame loop.

## 2. Velocity: bind a car to a road

`TrackSpline` segments specify horizontal `length` in meters, optional signed `curvature` in radians per meter and optional `elevation` change in meters. Positive curvature turns left toward negative X at the start. Positive offset is right. `sample(distance, lateral, height)` returns position, tangent, right normal, up, curvature and yaw.

```ts
import { TrackSpline, ArcadeVehiclePhysics, ChaseCameraRig } from '@mdeck/velocity'
import type { MDeckInputState } from '@mdeck/hal'
import type { PerspectiveCamera } from 'three'

function makeRoad(camera: PerspectiveCamera) {
  const track = new TrackSpline([
    { length: 80 }, { length: 60, curvature: 0.012, elevation: 3 },
    { length: 100, curvature: -0.006 },
  ])
  const car = new ArcadeVehiclePhysics()
  const rig = new ChaseCameraRig()
  return {
    road: track.buildRoad(16, 2),
    step(dt: number, pad: Readonly<MDeckInputState>) {
      car.update(dt, pad, track.sample(car.distance).curvature)
      if (pad.cameraToggle) rig.cycle()
      rig.update(camera, track, car, dt)
      return { pose: track.sample(car.distance, car.offset),
        finished: car.distance >= track.length, kph: car.kph }
    },
  }
}
```

Attach `road` to the scene once. Position the vehicle from `pose.position` and orient it with the tangent, up vector and car yaw. `speed` is m/s; `kph` is display speed. Feed `rpm`, `boosting` and a normalized slip magnitude to [SoundEngine](https://mdeck.games/docs/audio). The camera cycles chase, close and hood. An open spline clamps sampling at the ends; it does not stop the vehicle. For a closed route pass `true` as the second constructor argument and ensure position and heading meet.

## 3. Horizon: do not skip gates

`ArcadeFlightPhysics` uses Y up and negative Z forward. Orient a model with Euler order `YXZ` and `(pitch, yaw, roll)`. Use the segment between positions for passage tests. A point-only test can miss a thin gate during a long frame.

```ts
import { Vector3 } from 'three'
import { ArcadeFlightPhysics, SweptGateCourse, OpenZoneManager } from '@mdeck/horizon'
import type { MDeckInputState } from '@mdeck/hal'

function makeCourse() {
  const craft = new ArcadeFlightPhysics({ start: new Vector3(0, 66, 0) })
  const zones = new OpenZoneManager()
  const gates = new SweptGateCourse([
    { center: new Vector3(0, 66, -80), normal: new Vector3(0, 0, -1), radius: 9 },
  ])
  return (dt: number, pad: Readonly<MDeckInputState>) => {
    const zone = zones.update(craft.position)
    craft.update(dt, pad, zone.current)
    const crossed = gates.update(craft.previous, craft.position)
    return { crossed, complete: gates.complete, passed: gates.passed }
  }
}
```

Point the gate normal **in the allowed direction of travel**. A backward crossing scores nothing. The return value is the number crossed in order this update, not a permanent completion flag. Test center, rim, just outside and reverse. `OpenZoneManager` combines overlapping current velocities and reports newly collected IDs and local terrain height. Apply terrain rules yourself.

## 4. Stage: separate events from drawing

```ts
import { Vector3 } from 'three'
import { Stage3D, CameraRail, ZoneTriggerSystem, DialogueRunner } from '@mdeck/stage'

function makeScene(canvas: HTMLCanvasElement) {
  const view = new Stage3D(canvas)
  const rail = new CameraRail([new Vector3(0, 2, 8), new Vector3(6, 2, 4)])
  const lines = new DialogueRunner({ dock: { text: 'Last ferry at dusk.' } })
  const zones = new ZoneTriggerSystem([{
    id: 'dock', center: new Vector3(), radius: 2, once: true,
    onEnter: () => { lines.start('dock') },
  }])
  return {
    view,
    step(position: Vector3, progress: number, confirmEdge: boolean) {
      if (confirmEdge && lines.current) lines.advance()
      zones.update(position)
      view.camera.position.copy(rail.sample(progress))
      view.camera.lookAt(position)
      return lines.current?.text
    },
  }
}
```

The camera rail uses normalized distance, not point index. A zone checks distance at the supplied position; unlike a swept gate it may miss a fast crossing. Give each trigger a unique ID. `once` suppresses re-entry until reset. Route `view.render()`, `resize`, `setCRTFilter`, `getRenderStats` and `dispose` through the corresponding instance callbacks. Call `view.getRenderStats(true)` after swapping different-sized textures without changing the count. Dispose any detached scene objects separately.

## 5. Studio lighting and animated GLBs

Use Stage for a PS2-style scene with low-poly forms and physically based materials. `Stage3D.enableEnvironment(options?: EnvironmentOptions)` returns the generated Three.js texture. A procedural sky, horizon, ground and studio highlights are prefiltered by `PMREMGenerator` for image-based lighting (IBL). The result lights `MeshStandardMaterial` without setting the visible background or fetching an HDR file. The renderer defaults to ACES Filmic tone mapping for this pass.

| Optional property | Type | Default |
| --- | --- | --- |
| `sky` | `number` | `0x8ec5ff` |
| `horizon` | `number` | `0xfff3de` |
| `ground` | `number` | `0x3b3842` |
| `intensity` | `number` | `0.85` (scene environment) |
| `exposure` | `number` | `1.05` (renderer exposure) |
| `toneMapping` | `THREE.ToneMapping` | `THREE.ACESFilmicToneMapping` |

Bake at setup, not per frame. Re-enabling disposes the previous render target. `Stage3D.dispose()` clears the environment and frees the current target automatically; do not dispose the borrowed texture yourself.

- `loadGLTF(url: string, signal?: AbortSignal): Promise<{ scene: THREE.Group; animations: THREE.AnimationClip[] }>` loads a self-contained binary GLB. It requests 4× anisotropy on the base-color, normal and roughness maps, and returns an empty clip array for a static prop. `loadGLB` returns just the group.
- `fitHeight(root: THREE.Object3D, height: number, ground = true, flip = false): THREE.Group` reparents and offsets the object inside a uniformly scaled anchor. It centers X/Z and places the base at Y = 0, or centers Y too when `ground` is false. `flip` rotates the root by π around Y before measuring. Add the returned anchor, not the old root, to the scene. Use `1.8` for a character and `0.75` for a crate if one unit means one meter.

For a Mixamo-style skeletal rig, export compatible clips with the rig in one GLB. No automatic retargeting is performed. Bind `AnimationMixer` to the imported root; move the anchor independently. Create this helper per boot, forward `update(dt)` only during play, and call `dispose()` even if the load is pending.

```ts
import * as THREE from 'three'
import { Stage3D, fitHeight, loadGLTF, releaseObject3D } from '@mdeck/stage'

function characterScene(canvas: HTMLCanvasElement, url: string) {
  const stage = new Stage3D(canvas)
  stage.enableEnvironment({ exposure: 1.1 })
  stage.camera.position.set(0, 1, 4)
  const controller = new AbortController()
  const { signal } = controller
  let mixer: THREE.AnimationMixer | undefined
  const ready = loadGLTF(url, signal).then(({ scene, animations }) => {
    if (signal.aborted) return releaseObject3D(scene)
    stage.scene.add(fitHeight(scene, 1.8))
    if (animations.length) {
      mixer = new THREE.AnimationMixer(scene)
      mixer.clipAction(animations[0]).play()
    }
  }).catch(error => { if (!signal.aborted) throw error })
  return {
    stage, ready,
    update(dt: number) { mixer?.update(dt) },
    dispose() {
      controller.abort()
      mixer?.stopAllAction()
      if (mixer) mixer.uncacheRoot(mixer.getRoot())
      stage.dispose()
    },
  }
}
```

Return `ready` from `mount` so real load errors reach the host. Aborting on eject cancels the fetch; if decoding is already in flight, the loader releases late results before rejecting. Use a local preview URL or a packaged relative path where the console resolves cartridge assets. The helper uses `fetch`; it cannot download remote models or run under a blanket `connect-src 'none'` policy. In such a host parse bundled bytes instead. Check [embedded texture limits](https://mdeck.games/docs/graphics) on the final GLB.

## 6. Custom adapter test

Rust or C++ compiled to WebAssembly can own simulation and rendering behind a TypeScript factory. Bundle the module bytes, not a network loader. Copy normalized [pad](https://mdeck.games/docs/input) values into the simulation, pass seconds, present once and free module-owned buffers at eject. Do not ship a toolchain shim that relies on dynamic JavaScript evaluation. The [hardware limits](https://mdeck.games/docs/hardware) and [TRC](https://mdeck.games/docs/trc) are identical for all engines.
