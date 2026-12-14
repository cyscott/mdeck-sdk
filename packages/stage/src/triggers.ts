import { Vector3, MathUtils } from 'three'

export interface ZoneTrigger {
  id: string
  center: Vector3
  radius: number
  onEnter?: () => void
  onExit?: () => void
  once?: boolean
}
export class ZoneTriggerSystem {
  readonly zones: readonly ZoneTrigger[]
  private active = new Set<string>()
  private fired = new Set<string>()
  constructor(zones: readonly ZoneTrigger[] = []) {
    this.zones = zones
  }
  update(position: Vector3) {
    for (const zone of this.zones) {
      const { id, center, radius } = zone
      if (position.distanceToSquared(center) <= radius ** 2) {
        if (this.active.has(id) || (zone.once && this.fired.has(id))) continue
        this.active.add(id)
        this.fired.add(id)
        zone.onEnter?.()
      } else if (this.active.delete(id)) zone.onExit?.()
    }
  }
  reset() {
    this.active.clear()
    this.fired.clear()
  }
}

/** Piecewise linear camera path, parameterized by distance, not knot index. */
export class CameraRail {
  private points: Vector3[]
  private ends = [0]
  readonly length: number
  constructor(points: readonly Vector3[]) {
    if (points.length < 2) throw new RangeError('Rail needs two points')
    this.points = points.map((p) => p.clone())
    for (let i = 1; i < points.length; i++)
      this.ends.push(this.ends[i - 1] + points[i].distanceTo(points[i - 1]))
    this.length = this.ends.at(-1)!
  }
  sample(progress: number) {
    const d = MathUtils.clamp(progress, 0, 1) * this.length
    let i = 1
    while (this.ends[i] < d) i++
    const start = this.ends[i - 1]
    return this.points[i - 1].clone().lerp(this.points[i], (d - start) / (this.ends[i] - start || 1))
  }
}
export interface DialogueNode {
  text: string
  next?: string
  choices?: readonly { label: string; next: string }[]
}
export class DialogueRunner {
  private nodes: Readonly<Record<string, DialogueNode>>
  private id?: string
  constructor(nodes: Readonly<Record<string, DialogueNode>>) {
    this.nodes = nodes
  }
  get current() {
    return this.id === undefined ? undefined : this.nodes[this.id]
  }
  start(id: string) {
    if (!Object.hasOwn(this.nodes, id)) throw new RangeError(`Unknown dialogue: ${id}`)
    this.id = id
    return this.nodes[id]
  }
  advance(choice = 0): DialogueNode | undefined {
    const node = this.current
    if (node?.choices?.length && !node.choices[choice]) throw new RangeError('Invalid choice')
    const next = node?.choices?.[choice]?.next ?? node?.next
    if (next !== undefined) return this.start(next)
    this.id = undefined
  }
}
