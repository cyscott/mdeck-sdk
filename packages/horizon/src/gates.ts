import { Vector3 } from 'three'
export interface Gate {
  center: Vector3
  normal: Vector3
  radius: number
}
/** Return segment fraction at the forward crossing, not closest approach to a sphere. */
export function sweptGateIntersection(from: Vector3, to: Vector3, gate: Gate) {
  const delta = to.clone().sub(from)
  const advance = delta.dot(gate.normal)
  if (advance <= 0) return null
  const fraction = gate.center.clone().sub(from).dot(gate.normal) / advance
  if (fraction < 0 || fraction > 1) return null
  const hit = delta.multiplyScalar(fraction).add(from)
  return hit.distanceToSquared(gate.center) <= gate.radius ** 2 ? fraction : null
}
export class SweptGateCourse {
  readonly gates: readonly Gate[]
  private index = 0
  constructor(gates: readonly Gate[]) {
    if (gates.some((g) => !g.normal.lengthSq() || !(g.radius > 0))) throw new RangeError('Invalid gate')
    this.gates = gates
  }
  get passed() {
    return this.index
  }
  get complete() {
    return this.index === this.gates.length
  }
  get nextGate(): Gate | undefined {
    return this.gates[this.index]
  }
  reset() {
    this.index = 0
  }
  update(from: Vector3, to: Vector3) {
    const start = this.index
    let last = 0
    while (this.nextGate) {
      const t = sweptGateIntersection(from, to, this.nextGate)
      if (t === null || t < last) break
      last = t
      this.index++
    }
    return this.index - start
  }
  guidance(position: Vector3, yaw = 0) {
    if (!this.nextGate) return null
    const delta = this.nextGate.center.clone().sub(position)
    return {
      distance: delta.length(),
      lateral: delta.x * Math.cos(yaw) - delta.z * Math.sin(yaw),
      vertical: delta.y,
      direction: delta.normalize(),
    }
  }
}
