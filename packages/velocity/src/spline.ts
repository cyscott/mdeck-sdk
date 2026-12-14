import * as T from 'three'

export interface TrackSegment {
  /** Horizontal length in metres. */
  length: number
  /** Signed radians per metre; positive turns left toward -X. */
  curvature?: number
  /** Change in altitude over the segment, eased to level at the joins. */
  elevation?: number
}
type Leg = { start: number; origin: T.Vector3; yaw: number; segment: Required<TrackSegment> }

function center(leg: Leg, d: number) {
  const { length, curvature, elevation } = leg.segment
  const u = d / length,
    half = (d * curvature) / 2
  // Integrate the heading analytically. The sinc limit also handles straights.
  const chord = half === 0 ? d : (d * Math.sin(half)) / half
  return leg.origin
    .clone()
    .add(
      new T.Vector3(
        -chord * Math.sin(leg.yaw + half),
        elevation * u * u * (3 - 2 * u),
        -chord * Math.cos(leg.yaw + half),
      ),
    )
}
export class TrackSpline {
  private legs: Leg[] = []
  readonly length: number
  readonly closed: boolean
  constructor(segments: readonly TrackSegment[], closed = false) {
    if (!segments.length) throw new RangeError('Empty track')
    let origin = new T.Vector3(),
      yaw = 0,
      start = 0
    for (const { length, curvature = 0, elevation = 0 } of segments) {
      if (!(length > 0) || ![length, curvature, elevation].every(Number.isFinite))
        throw new RangeError('Invalid segment')
      const leg = { origin, yaw, start, segment: { length, curvature, elevation } }
      this.legs.push(leg)
      origin = center(leg, length)
      yaw += length * curvature
      start += length
    }
    if (closed && (origin.length() > 1e-5 || Math.abs(Math.sin(yaw / 2)) > 1e-5))
      throw new RangeError('Track ends do not meet')
    this.length = start
    this.closed = closed
  }
  sample(distance: number, lateral = 0, height = 0) {
    const d = this.closed
      ? T.MathUtils.euclideanModulo(distance, this.length)
      : T.MathUtils.clamp(distance, 0, this.length)
    const leg = this.legs.findLast((s) => s.start <= d)!
    const { length, curvature, elevation } = leg.segment
    const s = d - leg.start,
      u = s / length,
      yaw = leg.yaw + s * curvature
    const tangent = new T.Vector3(
      -Math.sin(yaw),
      (6 * u * (1 - u) * elevation) / length,
      -Math.cos(yaw),
    ).normalize()
    const normal = new T.Vector3(Math.cos(yaw), 0, -Math.sin(yaw)) // right lane direction
    const up = normal.clone().cross(tangent)
    const position = center(leg, s).addScaledVector(normal, lateral).addScaledVector(up, height)
    return { position, tangent, normal, up, curvature, yaw }
  }
  buildRoad(width = 16, step = 2) {
    if (!(width > 0 && step > 0)) throw new RangeError('Invalid ribbon dimensions')
    const group = new T.Group(),
      count = Math.ceil(this.length / step)
    function ribbon(track: TrackSpline, left: number, right: number, curb: boolean) {
      const points: number[] = [],
        index: number[] = [],
        uv: number[] = [],
        colors: number[] = []
      for (let i = 0; i <= count; i++) {
        const d = (track.length * i) / count
        for (const x of [left, right]) {
          const { position } = track.sample(d, x, curb ? 0.08 : 0)
          points.push(...position.toArray())
          colors.push(
            ...new T.Color(curb ? (Math.floor(d / 4) % 2 ? 0xff4338 : 0xfff8d8) : 0x49455c).toArray(),
          )
        }
        uv.push(0, d / 16, 1, d / 16)
        const j = i * 2
        if (i) index.push(j - 2, j - 1, j, j, j - 1, j + 1)
      }
      const g = new T.BufferGeometry()
      g.setAttribute('position', new T.Float32BufferAttribute(points, 3))
      g.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
      g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
      g.setIndex(index)
      g.computeVertexNormals()
      group.add(new T.Mesh(g, new T.MeshStandardMaterial({ vertexColors: true, side: T.DoubleSide })))
    }
    const edge = width / 2
    ribbon(this, -edge, edge, false)
    ribbon(this, -edge - 0.55, -edge, true)
    ribbon(this, edge, edge + 0.55, true)
    return group
  }
}
