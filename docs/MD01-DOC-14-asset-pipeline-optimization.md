---
docId: MD01-DOC-14
slug: assets
section: Tooling & AI Workflow
order: 13
title: Asset Pipeline & Optimization (GLB & Textures)
summary: Shrink raw AI-generated 3D meshes and oversized images into MD-01 budgets locally with mdeck optimize and optimize_assets.
---

## 1. Why raw AI exports fail silicon checks

**MD-01 · SDK 0.2.0.** Modern 3D generators (Meshy, Tripo, Rodin, photogrammetry) routinely output **500,000–2,900,000 triangle** GLB meshes with embedded **2048 × 2048 or 4096 × 4096** PNG textures. Image generators routinely output **1408 × 768** or larger rasters. Placing those exports straight into a stage directory immediately triggers hard cartridge rejections:

| Fault | Limit | Common raw export | MD-01 fix |
| --- | --- | --- | --- |
| `E-04` | `1024 px` max edge (`512 px` target) | 2048–4096 px embedded GLB maps, 1408 px covers | Resize loose and embedded textures to `<= 512 px` (`<= 256 px` for small props). |
| `E-14` | `150,000` static GLB tris (`100,000` warn) | Single 1.5M-tri Meshy hero GLB | Weld and decimate to `3,500–12,000` tris per hero, `500–3,500` per prop. |
| `E-02` | `128 MiB` resident RAM (with mipmaps) | Four 4096² textures = `341 MiB` VRAM alone | At `512 × 512`, one RGBA8 mip chain is only `1.33 MiB` (**64× smaller**). |
| `E-06` | `16 MiB` single file | Uncompressed 40 MiB GLB | Decimate geometry and re-pack embedded textures as core PNG/JPEG. |

## 2. Optimize locally with zero tokens

`mdeck optimize` (CLI) and `optimize_assets` (MCP) run **100% locally on your CPU** using `@gltf-transform`, `meshoptimizer` WASM, and `sharp`. They make zero network requests, spend zero AI tokens, and require no Blender installation.

```sh
# Preview exact reductions without modifying files:
mdeck optimize ./assets-raw --profile hero --dry-run

# Write MD-01-ready copies into your staging tree (keep raw masters untouched):
mdeck optimize ./assets-raw --out ./stage/assets --profile stage

# Optimize a single massive Meshy export to a strict prop budget:
mdeck optimize ./assets-raw/palm.glb --out ./stage/models/palm.glb --profile prop

# Tighten a whole stage in place and print JSON for automation:
mdeck optimize ./stage --max-texture 512 --max-tris 12000 --max-total-tris 90000 --json
```

In an AI coding assistant connected to `mdeck-mcp`, call `optimize_assets` directly before `inspect_assets` and `validate_project`:

```json
{
  "path": "/absolute/path/to/assets-raw",
  "out": "/absolute/path/to/stage/assets",
  "profile": "hero",
  "maxTexturePx": 512,
  "maxTriangles": 12000
}
```

### Profiles and budgets

| Profile | Max texture edge | Max tris / GLB | Total GLB cap | Typical use |
| --- | --- | --- | --- | --- |
| `stage` (default) | `512 px` | `20,000` | `90,000` | Mixed stage directory before packing |
| `hero` | `512 px` | `12,000` | `90,000` | Player vehicle, character, boss, landmark |
| `prop` | `256 px` | `3,500` | `90,000` | Trees, crates, lamps, pickups, modular buildings |

> **Tip — Generate game-ready topology upstream when available:** With `meshy-cli` `1.1.1+`, pass `--ai-model meshy-7.5 --should-texture=false --add-low-poly --low-poly-detail low --low-poly-target-formats glb` (then `meshy retexture create --input-task-id <low_poly_id> --texture-model meshy-7 --enable-pbr`) or Smart Topology (`--ai-model meshy-t2.5 --target-polycount 6000 --texture-model meshy-7 --enable-pbr`) to get clean baked-normal game topology before running `mdeck optimize` to cap embedded textures at `512 px`.

> **Keep raw masters out of `stage/`.** Put high-res Meshy and concept renders in `assets-raw/` and emit optimized copies into `stage/` with `--out`. If you optimize an existing stage in place and `manifest.json` already exists, refresh digests with `mdeck manifest ./stage --write` or `mdeck pack`.

## 3. How GLB optimization stays cartridge-safe

1. **Deduplicate and weld:** Merges duplicate accessors and coincident vertices so edge-collapse simplification does not stall on unwelded seams.
2. **Progressive error-bounded decimation:** Runs `MeshoptSimplifier` starting at low geometric error (`0.01`) and widens error only if needed to meet `--max-tris`, preserving UVs, normals, vertex colors, and skin weights (`JOINTS_0` / `WEIGHTS_0`).
3. **Core glTF 2.0 texture repacking:** Resizes embedded PNG/JPEG/WebP textures with `fit: 'inside'` (preserving aspect ratio), keeps PNG for alpha and data maps (normal, roughness/metallic, occlusion), compresses opaque color maps cleanly, and removes `EXT_texture_webp` so offline Three.js `GLTFLoader` needs zero extra decoders.
4. **Total-cartridge budget scaling:** When optimizing a directory whose GLBs sum above `maxTotalTriangles` (default `90,000`), per-GLB targets scale down proportionally so the complete cartridge stays below the `100,000` warning and `150,000` E-14 ceiling.

## 4. Scene, sprite, and audio prep rules

| Asset class | Target budget | Practical rule |
| --- | --- | --- |
| 3D GLB models | `<= 12k` hero, `<= 3.5k` prop, `<= 90k` total | Embed textures inside `.glb`; never use Draco compression or external `.bin`/URL references. Center pivot at ground contact (`y = 0`) and normalize world height at load time. |
| Repeated scenery | 1 shared GLB + `THREE.InstancedMesh` | Reuse one tree, lamp, or building mesh across dozens of placements to cut file count (`E-03`) and draw calls. |
| 2D sprites & UI | `<= 512 × 512` atlases (`<= 1024 px` hard cap) | Pack animation frames into sheets rather than loose files (`E-03` limit is 256 files total). |
| Cover & box art | `<= 1024 px` long edge | Use 3:4 portrait for retail Game Box covers (`768 × 1024` or `512 × 682`) and 16:9 for cartridge labels. |
| Music & SFX | Stereo `48 kHz` Ogg Vorbis / short WAV | Target `-14 LUFS` for looping music beds and `-18 LUFS` for ambient loops; keep total cartridge under `32 MiB` (`E-01`). |

After optimizing, always run `inspect_assets` and `validate_project` (or `mdeck inspect ./stage && mdeck validate ./stage`) to confirm `PASS` on real staged bytes, then verify runtime draw calls and frame time as described in [Graphics](https://mdeck.games/docs/graphics) and [TRC](https://mdeck.games/docs/trc).
