// Browser-safe mirror of the MD-01 HAL ABI. All capacities are bytes, not MB.
export const MD01_SDK_VERSION = '0.2.0'
export const MD01_LIMITS = Object.freeze({
  displayWidth: 640, displayHeight: 480, targetFps: 60, minFpsFloor: 30, maxDeltaSeconds: 0.05,
  maxCompressedBytes: 32 * 1024 * 1024, maxResidentBytes: 128 * 1024 * 1024,
  maxSingleAssetBytes: 16 * 1024 * 1024, maxAssetCount: 256,
  recommendedTextureEdge: 512, maxTextureEdge: 1024, maxSaveBytes: 256 * 1024,
  targetTrianglesPerFrame: 100_000, hardTrianglesCeiling: 150_000, maxPathLength: 128,
})
export const MD01_ERROR_CODES = Object.freeze({
  'E-01': 'CART_TOO_LARGE', 'E-02': 'RESIDENT_RAM_EXCEEDED', 'E-03': 'ASSET_COUNT_EXCEEDED',
  'E-04': 'TEXTURE_DIM_EXCEEDED', 'E-05': 'MCARD_SAVE_OVERFLOW', 'E-06': 'SINGLE_ASSET_TOO_LARGE',
  'E-07': 'SANDBOX_NETWORK_ESCAPE', 'E-08': 'SANDBOX_DOM_ESCAPE', 'E-09': 'MANIFEST_INVALID',
  'E-10': 'SDK_INCOMPATIBLE', 'E-11': 'ENTRY_OR_ART_MISSING', 'E-12': 'DIGEST_MISMATCH',
  'E-13': 'INVALID_ASSET_PATH', 'E-14': 'POLICY_OR_HASH_BLOCKED',
})
export type ErrorCode = keyof typeof MD01_ERROR_CODES
export interface ValidationIssue {
  code: ErrorCode
  name: string
  severity: 'error' | 'warning'
  message: string
  fix: string
  path?: string
  line?: number
  pattern?: string
}
export function issue(code: ErrorCode, message: string, fix: string, path?: string): ValidationIssue {
  return { code, name: MD01_ERROR_CODES[code], message, fix, path, severity: 'error' }
}
export interface Budget {
  compressedBytes: number
  residentEstimateBytes: number
  assetCount: number
  maxTextureWidth: number
  maxTextureHeight: number
  saveBytes: number
  largestAssetBytes: number
}
export function checkBudget(b: Budget): ValidationIssue[] {
  const l = MD01_LIMITS
  const checks: [number, number, ErrorCode, string][] = [
    [b.compressedBytes, l.maxCompressedBytes, 'E-01', 'Compress or remove cartridge assets.'],
    [b.residentEstimateBytes, l.maxResidentBytes, 'E-02', 'Reduce raw files and decoded mipmapped textures.'],
    [b.assetCount, l.maxAssetCount, 'E-03', 'Bundle or remove files.'],
    [Math.max(b.maxTextureWidth, b.maxTextureHeight), l.maxTextureEdge, 'E-04', 'Resize textures to at most 1024 px per edge.'],
    [b.saveBytes, l.maxSaveBytes, 'E-05', 'Reduce the UTF-8 encoded MCard save.'],
    [b.largestAssetBytes, l.maxSingleAssetBytes, 'E-06', 'Split or shrink the asset.'],
  ]
  return checks.filter(([n, limit]) => n > limit).map(([n, limit, code, fix]) => issue(code, `${n} exceeds ${limit}`, fix))
}
