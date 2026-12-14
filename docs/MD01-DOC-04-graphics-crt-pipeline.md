---
docId: MD01-DOC-04
slug: graphics
section: Core SDK & Engines
order: 5
title: Graphics, Shaders & CRT Pipeline
summary: Configure CRT and HD rendering, budget embedded textures, and measure GPU work per displayed frame.
---

## 1. Video output

**MD-01 · SDK 0.2.0.** Mount the renderer on the supplied canvas. Start with a 640 × 480 logical playfield, 4:3. HD changes presentation, not world units, collision distances or pad scaling. In CRT mode use a 640 × 480 backing buffer; do not multiply it by device pixel ratio.

```text
 update(dt) -> camera and animation -> visibility / LOD
                                             |
 render() <- HUD composition <- fog / shade <- opaque + blended draws
    |
    +-- CRT: 640 x 480 -> 4:3 presentation -> optional scanlines
    +-- HD:  viewport  -> scaled presentation
```

`resize(width, height)` supplies the current viewport. `setCRTFilter(enabled)` may arrive after resize, and may repeat the current value. Cache both quantities. Recalculate the drawing buffer, viewport and projection on either event. A mode change must not recreate the game instance.

| Game layout | CRT | Wide HD |
| --- | --- | --- |
| Fixed 2D | 640 × 480 logical pixels | Center with uniform scale; clear unused bars. |
| Perspective 3D | Frame for 4:3 | Recompute projection for the active viewport; retain a 4:3 safe region for critical cues. |
| HUD | Check text with scanlines on | Anchor to the same active rectangle as the scene. |

```ts
// Return a centered, integer 4:3 rectangle in backing-buffer pixels.
function playfield(width: number, height: number) {
  const k = Math.floor(Math.min(width / 4, height / 3))
  return { x: Math.floor((width - 4*k)/2), y: Math.floor((height - 3*k)/2),
           width: 4*k, height: 3*k }
}
```

At 1920 × 1080 this yields 1440 × 1080 at x = 240. Skip drawing if either extent is zero. In WebGL clear the full buffer before restricting the viewport; reset any scissor. When using Three.js, set the buffer size without taking ownership of CSS layout and call `camera.updateProjectionMatrix()` after changing aspect or FOV. See the [Canvas example](https://mdeck.games/docs/hal).

## 2. Material pass

Bake static shading into vertex colors where possible. Use a small lightmap for detail that cannot be represented by the mesh. Keep albedo in its source color space, decode before lighting and encode for output once. Do not apply a second display transform to an already display-referred shader.

```glsl
// GLSL ES fragment helper. eyeDepth is positive in front of the eye.
vec3 shade(vec3 albedo, vec3 baked, vec3 fogColor, float eyeDepth) {
    float fade = smoothstep(80.0, 220.0, eyeDepth);
    return mix(albedo * baked, fogColor, fade);
}
```

These distances are example scene units, not device constants. Place the far LOD transition inside the fog band. Cull geometry once it can no longer affect the image: fog alone does not reduce submitted triangles. Sort opaque surfaces for early depth rejection. Limit blended layers and full-screen passes; HD can be fill-rate limited even with modest geometry.

For a PS2-style PBR scene, call `stage.enableEnvironment()` once after constructing `Stage3D`. Its procedural studio lighting and ACES Filmic tone mapping need no downloaded HDR panorama. Set roughness deliberately, then compare the brightest metal and darkest fabric in both CRT and HD. Adjust exposure before repainting the albedo. See [Stage lighting and animated GLBs](https://mdeck.games/docs/engines#studio-lighting-and-animated-glbs).

## 3. Offline model inspection

1. Apply the export scale and verify normals and winding. Remove unused mesh variants. Triangulate or inspect the final triangle count, not the authoring tool's polygon count.
2. Prefer 512 × 512 maps. A 1024 × 1024 RGBA8 image costs 4.00 MiB base or about 5.33 MiB mipmapped. A 2048 × 2048 image costs 16.00 / 21.33 MiB and fails E-04. A 2048 × 64 strip also fails.
3. Export glTF 2.0 binary (`.glb`). Embed images in buffer views or supported image data URIs. Check each embedded image after export. Reducing only the loose PNG does not repair an old GLB. The validator reads PNG, JPEG, WebP, GIF and BMP headers; header recognition does not guarantee renderer support.
4. Inspect the final file and its decoded textures. An entire GLB must also pass the 16 MiB single-file test. Keep the [resident ledger](https://mdeck.games/docs/hardware) separate from download size.

## 4. Frame instrumentation

The HAL's optional `getRenderStats()` reports `triangles`, `calls`, `geometries`, `textures` and optional `textureVramBytes`. In Three.js use the render counters for work and memory counters for object counts. For multiple passes, account for all passes before resetting. A GLB primitive count cannot predict clipping, instancing or the number of passes. The validator also checks the sum of triangles across GLB meshes, warning above 100,000 and rejecting above 150,000 (E-14).

```ts
import { HardwareWatchdog, estimateTextureVramBytes } from '@mdeck/hal'

// Host-side profiler test. Pass real elapsed seconds, not simulation dt.
const monitor = new HardwareWatchdog()
const frame = monitor.recordFrame(1 / 60, {
  triangles: 105000, calls: 76, geometries: 32, textures: 8,
  textureVramBytes: 8 * estimateTextureVramBytes(512, 512),
})
const warnings = frame.violations // triangles: warning, not a fault
```

| Counter | Action |
| --- | --- |
| Greater than 100,000 triangles/frame | Warning. Reduce distant detail and the visible instance set. |
| Greater than 150,000 triangles/frame | Profiler fault. Reduce the peak, not just the average. |
| Sustained below 30 fps | Inspect the worst frame; compare CRT to HD, then disable passes individually. Target 60 fps. |
| Texture bytes over 128 MiB | Profiler fault. The full resident test includes files as well. |

The watchdog computes frame rate over up to 60 samples. Missing statistics default to zero; zero is not proof of no allocation. Record a baseline, restart the busiest scene repeatedly and eject. Release render targets, buffers, materials and textures, including shared resources at their last use. Reset renderer state before returning a reusable canvas. Consult [TRC-004 and TRC-014](https://mdeck.games/docs/trc).
