export const MD01_SDK_VERSION = '0.2.0'
export const MD01_LIMITS = Object.freeze({
  displayWidth: 640,
  displayHeight: 480,
  targetFps: 60,
  minFpsFloor: 30,
  maxDeltaSeconds: 0.05,
  maxCompressedBytes: 32 * 1024 * 1024,
  maxResidentBytes: 128 * 1024 * 1024,
  maxSingleAssetBytes: 16 * 1024 * 1024,
  maxAssetCount: 256,
  recommendedTextureEdge: 512,
  maxTextureEdge: 1024,
  maxSaveBytes: 256 * 1024,
  targetTrianglesPerFrame: 100_000,
  hardTrianglesCeiling: 150_000,
  maxPathLength: 128,
} as const)

function fault<const N extends string>(name: N, summary: string, remedy: string) {
  return Object.freeze({ name, severity: 'error' as const, summary, remedy })
}
export const MD01_ERROR_CODES = Object.freeze({
  'E-01': fault(
    'CART_TOO_LARGE',
    'Compressed MCart exceeds 32 MiB.',
    'Compress media or remove unused files.',
  ),
  'E-02': fault(
    'RESIDENT_RAM_EXCEEDED',
    'Resident data exceeds 128 MiB.',
    'Unload old zones and reduce decoded assets.',
  ),
  'E-03': fault('ASSET_COUNT_EXCEEDED', 'Over 256 assets.', 'Atlas sprites and combine small files.'),
  'E-04': fault(
    'TEXTURE_DIM_EXCEEDED',
    'Texture edge exceeds 1024 px.',
    'Resample to 512 px where possible.',
  ),
  'E-05': fault('MCARD_SAVE_OVERFLOW', 'Save exceeds 256 KiB.', 'Compact the UTF-8 payload before writing.'),
  'E-06': fault('SINGLE_ASSET_TOO_LARGE', 'One asset exceeds 16 MiB.', 'Re-encode or split the asset.'),
  'E-07': fault(
    'SANDBOX_NETWORK_ESCAPE',
    'External network access attempted.',
    'Bundle resources inside the cartridge.',
  ),
  'E-08': fault(
    'SANDBOX_DOM_ESCAPE',
    'Access outside the game surface.',
    'Use only the supplied canvas and HUD.',
  ),
  'E-09': fault(
    'MANIFEST_INVALID',
    'Manifest does not match the cartridge schema.',
    'Correct fields and run validation again.',
  ),
  'E-10': fault(
    'SDK_INCOMPATIBLE',
    'SDK is outside the declared range.',
    'Target a supported runtime and retest.',
  ),
  'E-11': fault('ENTRY_OR_ART_MISSING', 'Entry or cover is absent.', 'Check asset paths and filename case.'),
  'E-12': fault(
    'DIGEST_MISMATCH',
    'Asset integrity check failed.',
    'Rebuild the package from trusted sources.',
  ),
  'E-13': fault(
    'INVALID_ASSET_PATH',
    'Unsafe or excessive asset path.',
    'Use short relative paths without traversal.',
  ),
  'E-14': fault(
    'POLICY_OR_HASH_BLOCKED',
    'Policy blocks this release or digest.',
    'Review distribution policy and contact support.',
  ),
})
export type MD01ErrorCode = keyof typeof MD01_ERROR_CODES

function rule<const I extends string>(id: I, summary: string, errorCode?: MD01ErrorCode) {
  return Object.freeze({ id, summary, errorCode })
}
export const MD01_TRC_RULES = Object.freeze([
  rule('TRC-001', 'Render legibly at 640×480 and resize for HD.'),
  rule('TRC-002', 'Target 60 FPS and sustain at least 30 FPS.'),
  rule('TRC-003', 'Clamp simulation steps to 50 ms.'),
  rule('TRC-004', 'Target 100,000 triangles; never exceed 150,000 per frame.'),
  rule('TRC-005', 'Compress MCart to 32 MiB or less.', 'E-01'),
  rule('TRC-006', 'Keep resident assets within 128 MiB.', 'E-02'),
  rule('TRC-007', 'Ship at most 256 assets.', 'E-03'),
  rule('TRC-008', 'Prefer 512 px textures; max edge 1024 px.', 'E-04'),
  rule('TRC-009', 'Keep individual assets within 16 MiB.', 'E-06'),
  rule('TRC-010', 'Mount only on the supplied surfaces.'),
  rule('TRC-011', 'Stop simulation and silence all voices on pause.'),
  rule('TRC-012', 'Honor mute across pause, resume and restart.'),
  rule('TRC-013', 'Cancel pending loads, listeners and timers on eject.'),
  rule('TRC-014', 'Dispose all GPU, audio and HUD resources on eject.'),
  rule('TRC-015', 'Make essential controls available on keyboard, gamepad and touch.'),
  rule('TRC-016', 'Reserve menu for the system; consume toggle edges once.'),
  rule('TRC-017', 'Use only the cartridge MCard port and migrate versioned data.'),
  rule('TRC-018', 'Limit serialized saves to 256 KiB UTF-8.', 'E-05'),
  rule('TRC-019', 'Do not access external networks.', 'E-07'),
  rule('TRC-020', 'Never traverse or modify host DOM.', 'E-08'),
  rule('TRC-021', 'Validate manifest format, SDK range, entry and artwork.', 'E-09'),
  rule('TRC-022', 'Use canonical relative asset paths of at most 128 characters.', 'E-13'),
  rule('TRC-023', 'Use stable file order, normalized timestamps and SHA-256 digests.', 'E-12'),
  rule('TRC-024', 'Respect release policy and digest blocks.', 'E-14'),
] as const)

/** Uncompressed RGBA8, including the exact mip tail down to 1×1. */
export function estimateTextureVramBytes(width: number, height: number, withMipmaps = true) {
  if (![width, height].every((n) => Number.isSafeInteger(n) && n > 0))
    throw new RangeError('Invalid texture extent')
  let bytes = 0
  for (;;) {
    bytes += width * height * 4
    if (!withMipmaps || (width === 1 && height === 1)) return bytes
    width = Math.max(1, Math.floor(width / 2))
    height = Math.max(1, Math.floor(height / 2))
  }
}
