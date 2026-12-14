import { MD01_LIMITS as limits } from './limits.ts'
import type { MDeckBudgetViolation, MDeckRenderStats, MDeckTelemetrySnapshot } from './types.ts'

export class HardwareWatchdog {
  private frames: number[] = []
  private elapsed = 0
  private slowSeconds = 0
  private latest: MDeckTelemetrySnapshot = {
    fps: 0,
    frameTimeMs: 0,
    triangles: 0,
    calls: 0,
    geometries: 0,
    textures: 0,
    textureVramBytes: 0,
    activeGpuObjects: 0,
    violations: [],
  }

  /** Pass wall time in seconds, not the clamped simulation step. */
  recordFrame(dt: number, stats: Partial<MDeckRenderStats> = {}): MDeckTelemetrySnapshot {
    if (!Number.isFinite(dt) || dt < 0) throw new RangeError('Invalid frame time')
    if (dt > 0) {
      this.frames.push(dt)
      this.elapsed += dt
      if (this.frames.length > 60) this.elapsed -= this.frames.shift()!
    }
    const fps = this.elapsed ? this.frames.length / this.elapsed : 0
    this.slowSeconds = fps < limits.minFpsFloor - 1e-6 && dt > 0 ? this.slowSeconds + dt : 0
    const { triangles = 0, calls = 0, geometries = 0, textures = 0, textureVramBytes = 0 } = stats
    const violations: MDeckBudgetViolation[] = []
    if (triangles > limits.targetTrianglesPerFrame) {
      const fault = triangles > limits.hardTrianglesCeiling
      violations.push({
        metric: 'triangles',
        severity: fault ? 'fault' : 'warning',
        value: triangles,
        limit: fault ? limits.hardTrianglesCeiling : limits.targetTrianglesPerFrame,
      })
    }
    if (this.slowSeconds >= 1 - 1e-6 && this.frames.length >= 2)
      violations.push({ metric: 'fps', severity: 'warning', value: fps, limit: limits.minFpsFloor })
    if (textureVramBytes > limits.maxResidentBytes)
      violations.push({
        metric: 'textureVramBytes',
        severity: 'fault',
        value: textureVramBytes,
        limit: limits.maxResidentBytes,
      })
    this.latest = {
      fps,
      frameTimeMs: fps ? 1000 / fps : 0,
      triangles,
      calls,
      geometries,
      textures,
      textureVramBytes,
      activeGpuObjects: geometries + textures,
      violations,
    }
    return this.latest
  }
  snapshot() {
    return this.latest
  }
  telemetry() {
    const s = this.latest
    const flags = s.violations.map((v) => `${v.severity.toUpperCase()}:${v.metric}`)
    return [
      `${s.fps.toFixed(1)} FPS`,
      `${s.frameTimeMs.toFixed(1)} ms`,
      `${s.triangles} tris`,
      `${s.calls} calls`,
      `${(s.textureVramBytes / 1048576).toFixed(2)} MiB tex`,
      `${s.activeGpuObjects} GPU`,
      ...flags,
    ].join(' · ')
  }
}
