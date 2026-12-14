import { Vector3 } from 'three'
interface SphereZone {
  center: Vector3
  radius: number
}
export interface Collectible extends SphereZone {
  id: string
}
/** Additional world-space velocity in m/s; positive Y is an updraft. */
export interface Current extends SphereZone {
  velocity: Vector3
}
export interface Island {
  x: number
  z: number
  radius: number
  height: number
}
export interface OpenZoneOptions {
  collectibles?: readonly Collectible[]
  currents?: readonly Current[]
  islands?: readonly Island[]
}
export class OpenZoneManager {
  private options: OpenZoneOptions
  private collected = new Set<string>()
  constructor(options: OpenZoneOptions = {}) {
    this.options = options
  }
  reset() {
    this.collected.clear()
  }
  heightAt(x: number, z: number) {
    let height = 0
    for (const island of this.options.islands ?? []) {
      const r = Math.hypot(x - island.x, z - island.z) / island.radius
      if (r < 1) height = Math.max(height, island.height * (1 - r * r * (3 - 2 * r)))
    }
    return height
  }
  update(position: Vector3) {
    const inside = (zone: SphereZone) => position.distanceToSquared(zone.center) <= zone.radius ** 2
    const collected: string[] = []
    for (const item of this.options.collectibles ?? [])
      if (!this.collected.has(item.id) && inside(item)) {
        collected.push(item.id)
        this.collected.add(item.id)
      }
    const current = new Vector3()
    for (const zone of this.options.currents ?? []) if (inside(zone)) current.add(zone.velocity)
    return { collected, current, height: this.heightAt(position.x, position.z) }
  }
}
