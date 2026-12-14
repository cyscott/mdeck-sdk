---
docId: MD01-DOC-01
slug: hardware
section: Hardware & Architecture
order: 2
title: MD-01 Hardware Architecture & Limits
summary: Silicon budgets, hard rejection ceilings, memory maps, and fault codes for MDeck 01.
---

## 1. System boundary

**MDECK 01 (MD-01) · SDK 0.2.0.** The hardware contract is a portable set of resource limits and service ports. A faster development machine does not increase any allowance. A cartridge owns one game instance, not the console clock, storage device or player account.

```text
 .mcart -> verify manifest, files, budgets and policy -> admit / reject
                                                           |
 +------------------------ release sandbox ----------------v-------+
 | game -> Velocity / Horizon / Stage / custom -> MDeck Core HAL    |
 |         canvas + HUD     pad sample     sound     save port     |
 +------------|-----------------^------------|-----------|---------+
              v                 |            v           v
         presentation       OS clock       mixer       MCard
```

**Exceed a hard cartridge limit and the game will NOT pack and will NOT boot.** A runtime operation has its own gate: an oversized save is refused when written; a forbidden connection is blocked even if a static scan missed it. Frame and triangle budgets require a running game, not just an archive inspection.

### MD-Link peripheral

Like MCard, [MD-Link](https://mdeck.games/docs/multiplayer) is a port on the host. A cartridge can send bounded game data through `host.net`, never choose a destination server or open a connection. Only the console can admit a player to a room after explicit consent. E-07 still applies to every bundled dependency. The game must run without the device.

## 2. Resource map

The regions below are accounting domains, not memory addresses. MiB = 1,048,576 bytes; KiB = 1,024 bytes. Equality is allowed at a numeric maximum.

| Region | MD-01 allocation | Test point |
| --- | --- | --- |
| MCart | 32 MiB (33,554,432 bytes) compressed `.mcart` | Final package, E-01 |
| Resident assets | 128 MiB (134,217,728 bytes) | Uncompressed assets plus decoded RGBA8 mipmapped textures, E-02 |
| File directory | 256 assets maximum | Count packaged files, including entry, art and descriptors, E-03 |
| Texture unit | 512 × 512 recommended; 1024 × 1024 px maximum | Each axis, including images embedded in `.glb`, E-04 |
| MCard | 256 KiB (262,144 UTF-8 bytes) | One serialized record per `gameId` + `saveSchema`, E-05 |
| Single asset | 16 MiB (16,777,216 bytes) | Each uncompressed file, E-06 |
| Network | Zero external calls; `connect-src 'none'` | Static check and sandbox, E-07 |
| Execution | No `eval`, `new Function` or host DOM escapes | Static check and sandbox, E-08 |

| Real-time subsystem | Operating point | Verification |
| --- | --- | --- |
| Display | Native 640 × 480, 4:3 CRT; optional HD viewport scaling | Toggle both ways during play |
| Frame clock | 60 fps target (16.67 ms); 30 fps floor (33.33 ms) | Profile the busiest playable scene |
| Update | Seconds, `0 <= dt <= 0.05` | Stall and resume; never integrate a background interval |
| Visible geometry | 100,000 triangles/frame target; 150,000 profiler ceiling | Include repeated instances and secondary passes in the workload audit |

## 3. Texture ledger

A small compressed PNG can occupy more memory than a large mesh. RGBA8 takes four bytes per texel. For a square power-of-two image the successive levels cost `B + B/4 + B/16 + ...`, approximately `4B/3`. Count the encoded file in uncompressed assets and the decoded chain in texture memory. Do not deduct the encoded image just because its pixels were uploaded.

| Square edge | Base | Full chain, rounded | Decision |
| --- | --- | --- | --- |
| 512 | 1.00 MiB | 1.33 MiB | Standard |
| 1024 | 4.00 MiB | 5.33 MiB | Maximum |
| 2048 | 16.00 MiB | 21.33 MiB | E-04 even if the package fits |

```ts
// Exact texel count through 1x1; positive integer dimensions.
function rgba8Chain(w: number, h: number): number {
  let bytes = 0
  for (;;) {
    bytes += w * h * 4
    if (w === 1 && h === 1) return bytes
    w = Math.max(1, Math.floor(w / 2))
    h = Math.max(1, Math.floor(h / 2))
  }
}
```

The HAL helper `estimateTextureVramBytes(w, h)` sums the actual levels as above. For the validator ledger use `Math.ceil(w * h * 4 * (4 / 3))` per texture. The estimates can differ, particularly for thin images. Check both.

For example, 20 maps at 1024² plus 24 MiB of files require approximately **130.67 MiB**. E-02 applies even if every image passes E-04. Reducing one map to 512² saves 4 MiB in decoded storage alone. Leave additional headroom for render targets, geometry, audio and temporary allocations; a passing file estimate is not a peak-memory measurement.

## 4. Fault register

| Code | Symbol | Recovery action |
| --- | --- | --- |
| E-01 | `CART_TOO_LARGE` | Remove unused content and measure the compressed output again. |
| E-02 | `RESIDENT_RAM_EXCEEDED` | Reduce decoded pixel area and resident file bytes. |
| E-03 | `ASSET_COUNT_EXCEEDED` | Prune duplicates; combine small sprites within the dimension limit. |
| E-04 | `TEXTURE_DIM_EXCEEDED` | Resample the offending axis; re-export embedded model images. |
| E-05 | `MCARD_SAVE_OVERFLOW` | Serialize fewer fields and count UTF-8 bytes before retrying. |
| E-06 | `SINGLE_ASSET_TOO_LARGE` | Simplify the model or shorten the recording; archive compression alone cannot help. |
| E-07 | `SANDBOX_NETWORK_ESCAPE` | Bundle dependencies and remove remote calls and analytics. |
| E-08 | `SANDBOX_DOM_ESCAPE` | Remove dynamic compilation and host access; use the supplied ports. |
| E-09 | `MANIFEST_INVALID` | Check required fields, types and versions against the authoring schema. |
| E-10 | `SDK_INCOMPATIBLE` | Target a supported SDK after testing against it. |
| E-11 | `ENTRY_OR_ART_MISSING` | Restore both files and check relative path spelling. |
| E-12 | `DIGEST_MISMATCH` | Rebuild from trusted sources and regenerate hashes; never edit a sealed release. |
| E-13 | `INVALID_ASSET_PATH` | Use unique normalized relative file names within the project. |
| E-14 | `POLICY_OR_HASH_BLOCKED` | Read the diagnostic: check media validity and static GLB totals, or review the policy decision and appeal with evidence. |

For acceptance procedures see the [TRC](https://mdeck.games/docs/trc). For measurement and repair see [Packaging](https://mdeck.games/docs/packaging), [Graphics](https://mdeck.games/docs/graphics) and [MCard](https://mdeck.games/docs/mcard).
