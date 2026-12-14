---
docId: MD01-DOC-15
slug: craft
section: Core SDK & Engines
order: 11
title: Game-Feel & Visual Craft
summary: Move past untextured primitive boxes with PS2-era lighting, shader patterns, responsive controls, audio foley, and CRT-legible HUD design.
---

## 1. Beyond flat primitive demos

**MD-01 · SDK 0.2.0.** Passing [TRC](https://mdeck.games/docs/trc) guarantees a cartridge boots safely; it does not make a game memorable. Untextured boxes under one white directional light read as a throwaway prototype. Great MDeck 01 games treat the **640 × 480 CRT** and **100,000-triangle** target like a golden-age Dreamcast / PS2 console: strong silhouettes, atmospheric lighting, tactile controls, layered sound, and an inviting title screen.

| Pillar | Prototype trap | MD-01 craft bar |
| --- | --- | --- |
| Lighting & mood | Single white `DirectionalLight` + black void | Procedural `PMREMGenerator` environment + warm/cool hemisphere bounce + horizon-matched `FogExp2` |
| Geometry & art | Raw `BoxGeometry` with solid hex colors | Optimized GLBs (`optimize_assets`) or faceted silhouettes with vertex-color AO, trim decals, and grounded shadows |
| Movement feel | Raw instant velocity on key press | Acceleration curves, input buffering, coyote time, hitstop, and spring-damped camera lag |
| Feedback & audio | Silent state changes or single raw beep | Synchronized particles, camera kick, flash frames, and layered `SoundEngine` foley + music beds |
| Presentation | Dead HTML menu over black screen | Live 3D attract camera behind a clean title overlay, instant restart, and CRT-safe HUD margins |

## 2. Lighting, PMREM, and atmosphere

Always give PBR meshes an environment map so metallic trim, windows, and wet roads catch real specular highlights instead of turning flat gray. Generate a lightweight procedural room/sky environment once at `mount()` with `THREE.PMREMGenerator` (zero external HDR files needed) and dispose of the render target at `dispose()`.

```ts
import * as THREE from 'three'

export function installConsoleLighting(scene: THREE.Scene, renderer: THREE.WebGLRenderer) {
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.08

  // Cheap procedural sky/ground environment (zero network or HDR asset cost).
  const envScene = new THREE.Scene()
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(20, 16, 12),
    new THREE.MeshBasicMaterial({ color: 0xffb88c, side: THREE.BackSide }),
  )
  envScene.add(sky)
  const pmrem = new THREE.PMREMGenerator(renderer)
  const envRT = pmrem.fromScene(envScene, 0.04)
  scene.environment = envRT.texture
  pmrem.dispose()
  sky.geometry.dispose()
  sky.material.dispose()

  const hemi = new THREE.HemisphereLight(0xffe1c4, 0x26344d, 0.85)
  const sun = new THREE.DirectionalLight(0xfff0d4, 1.8)
  sun.position.set(18, 28, 12)
  scene.add(hemi, sun)
  scene.fog = new THREE.FogExp2(0x281e36, 0.0085)

  return () => {
    scene.environment = null
    envRT.dispose()
  }
}
```

## 3. Signature material and shader patterns

Match your shading model to the genre rather than defaulting every object to plastic `MeshStandardMaterial`:

| Look | Recipe | Performance note |
| --- | --- | --- |
| Stylized PS2 PBR | `MeshStandardMaterial` + `512 px` albedo + vertex-color crevices + `roughness` variation (`0.25` painted car body, `0.85` stone) | Keep `envMapIntensity` around `0.7–1.1` so colors stay saturated on CRT. |
| Cel / Toon adventure | `MeshToonMaterial` + a 4×1 `DataTexture` (`NearestFilter`) gradient map + inverted-hull outline on heroes | Zero extra passes; reads crisply at 640 × 480. |
| Wet sunset asphalt | Tileable `256 px` noise roughness map (`0.18` puddles, `0.75` dry lane) + emissive painted centerlines | Strong depth and speed cues at minimal triangle cost. |
| Tropical / lagoon water | Subdivided plane with vertex wave displacement + animated scrolling normal/foam UV + Fresnel rim toward horizon | Use a single draw call across the visible sea. |
| HD-2D / sprite foliage | Packed `<= 512 px` sprite sheet (`NearestFilter`) + `alphaTest: 0.5` + grounded dark blob shadow under every actor | `alphaTest` writes depth cleanly and avoids transparent sort flicker. |

> **Ground every moving actor.** A soft dark disc decal placed `0.03` units above the surface directly beneath the player, enemy, or vehicle instantly communicates jump height and lane position — far cheaper and cleaner than high-res cascaded shadow maps.

## 4. Responsive controls and tactile juice

Small timing windows separate snappy console controls from frustrating ones. Clamp `dt <= 0.05` and apply frame-rate-independent damping (`1 - Math.exp(-k * dt)`):

```ts
// Input buffer + coyote time + exponential spring camera follow:
if (input.justPressed.a) jumpBuffer = 0.12
coyote = grounded ? 0.1 : Math.max(0, coyote - dt)
if (jumpBuffer > 0 && coyote > 0) {
  vy = JUMP_SPEED
  jumpBuffer = 0
  coyote = 0
  squash = 0.22 // stretch vertically on takeoff
}
jumpBuffer = Math.max(0, jumpBuffer - dt)

// Hitstop freeze (35–65 ms) + decaying trauma camera shake:
if (hitstop > 0) { hitstop = Math.max(0, hitstop - dt); return }
trauma = Math.max(0, trauma - dt * 2.4)
const shake = trauma * trauma * 0.35
```

- **Telegraph and follow-through:** Lean vehicles into turns, dip character knees on landing, widen FOV by `6–10°` during boost/dash, and spawn brief spark/dust bursts on contact.
- **Audio foley (`@mdeck/audio`):** Pair every major state change (jump, land, drift entry, ring pickup, hit, UI confirm) with a short layered sound (low punch + crisp transient + pitch-escalating combo chime). Keep loops musical and subtle so SFX cuts through.
- **Emotion and pacing:** Hook players in the first 5 seconds with a live-rendered attract camera over your actual world, one unmistakable goal landmark ahead, a tight 30-second risk/reward micro-loop, and a clean end-of-run summary that writes personal bests to [MCard](https://mdeck.games/docs/mcard).

### Remote motion at 15 Hz

Do not wait for a room round trip to animate the local player. [MD-Link](https://mdeck.games/docs/multiplayer) sends at most 15 state samples per second. Hold each validated target and blend toward it every simulation step with `interpolatePose(current, target, 1 - Math.exp(-18 * dt))` from `@mdeck/hal`. Reset the prior pose on a teleport or new round. Interpolate the picture, not the score or a one-shot input.

## 5. CRT 4:3 legibility and HUD safe area

Every MDeck 01 cartridge runs on a curved **640 × 480** CRT with scanlines as well as HD mode. Design UI for the 640 × 480 canvas first:

| Element | Safe guideline | Why |
| --- | --- | --- |
| Safe margin | Keep all HUD inside `24 px` inset (`4%` from edges) | Prevents CRT bezel/curvature clipping in the corners. |
| Typography | Minimum `14 px` labels, `20–28 px` numbers, tabular numerals | Small thin fonts blur across scanlines and shadow-mask grille. |
| Contrast | Semi-opaque dark pill backing or `2 px` dark shadow behind light ink | Stays legible against both bright sunsets and dark tunnels. |
| Sightline | Keep the center `50%` of the frame clear during play | Never park tutorials or modal boxes over the player avatar or horizon. |

Test every visual change live in the console with `mdeck run ./stage --watch` (or `mdeck_run_cartridge`) and toggle between **CRT** and **HD** in the MDeck System menu (`Esc`). For asset budgets and GLB decimation, see [Asset Pipeline & Optimization](https://mdeck.games/docs/assets).
