import { MathUtils, Vector3 } from 'three'

export interface FlightInput {
  steer: number
  vertical: number
  drift: boolean
  boost: boolean
}
export interface FlightOptions {
  floor?: number
  ceiling?: number
  start?: Vector3
  cruise?: number
  afterburner?: number
}

/** World pose: metres, radians, Y up, -Z forward. Apply (pitch, yaw, roll) in YXZ order. */
export class ArcadeFlightPhysics {
  readonly position: Vector3
  readonly previous: Vector3
  readonly forward = new Vector3(0, 0, -1)
  readonly floor: number
  readonly ceiling: number
  readonly cruise: number
  readonly afterburner: number
  speed: number
  pitch = 0
  yaw = 0
  bank = 0
  spin = 0
  private held = false
  private side = 1
  private remaining = 0
  get roll() {
    return this.bank + this.spin
  }
  constructor({
    floor = 8,
    ceiling = 275,
    start = new Vector3(0, 66, 0),
    cruise = 54,
    afterburner = 94,
  }: FlightOptions = {}) {
    if (floor > ceiling) throw new RangeError('Invalid altitude range')
    this.floor = floor
    this.ceiling = ceiling
    this.cruise = cruise
    this.afterburner = afterburner
    this.speed = cruise
    this.position = start.clone()
    this.position.y = MathUtils.clamp(start.y, floor, ceiling)
    this.previous = this.position.clone()
  }
  update(dt: number, input: Readonly<FlightInput>, current?: Vector3) {
    if (input.drift && !this.held && !this.remaining) {
      this.remaining = 1
      this.side = input.steer < 0 ? -1 : 1
    }
    this.held = input.drift
    this.remaining = Math.max(0, this.remaining - dt / 1.02)
    this.spin = this.side * 2 * Math.PI * this.remaining ** 2 * (3 - 2 * this.remaining)
    this.speed = MathUtils.damp(this.speed, input.boost ? this.afterburner : this.cruise, 3, dt)
    this.bank = MathUtils.damp(this.bank, -input.steer * 0.98, 5, dt)
    this.pitch = MathUtils.damp(this.pitch, -input.vertical * 0.57, 5, dt)
    this.yaw += this.bank * dt * 1.13
    this.forward.set(
      -Math.sin(this.yaw) * Math.cos(this.pitch),
      Math.sin(this.pitch),
      -Math.cos(this.yaw) * Math.cos(this.pitch),
    )
    this.previous.copy(this.position)
    this.position.addScaledVector(this.forward, this.speed * dt)
    if (current) this.position.addScaledVector(current, dt)
    this.position.y = MathUtils.clamp(this.position.y, this.floor, this.ceiling)
    return this
  }
}
