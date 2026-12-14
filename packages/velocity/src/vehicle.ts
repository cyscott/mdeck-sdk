export interface VehicleInput {
  steer: number
  throttle: number
  brake: number
  drift: boolean
  boost: boolean
}
const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n))
const damp = (a: number, b: number, rate: number, dt: number) => b + (a - b) * Math.exp(-rate * dt)
const gearEnds = [48, 92, 139, 185, 239, 285]

/** Road-relative metres, seconds and radians. Positive offset is right. */
export class ArcadeVehiclePhysics {
  distance = 0
  offset = 0
  lateralSpeed = 0
  speed = 0
  steer = 0
  slipAngle = 0
  yaw = 0
  nitro = 1
  boosting = false
  drifting = false
  hitWall = false
  private yawRate = 0
  private exhausted = false
  private brakeHeld = false
  private slideTime = 0
  get kph() {
    return this.speed * 3.6
  }
  get gear() {
    return Math.min(6, 1 + gearEnds.filter((k) => k < this.kph).length)
  }
  /** Normalized engine speed for MotorSynth. */
  get rpm() {
    const gear = this.gear,
      start = gearEnds[gear - 2] ?? 0,
      idle = gear === 1 ? 0.15 : 0.52
    return Math.min(1, idle + ((1 - idle) * (this.kph - start)) / (gearEnds[gear - 1] - start))
  }
  update(dt: number, input: Readonly<VehicleInput>, curvature = 0, wall = 7.15) {
    const brake = input.brake > 0.2
    this.steer = damp(this.steer, input.steer, 12, dt)
    if (brake && !this.brakeHeld && Math.abs(input.steer) > 0.13) this.slideTime = 0.82
    this.brakeHeld = brake
    this.slideTime = Math.max(0, this.slideTime - dt)
    this.drifting = (this.slideTime > 0 || input.drift) && this.speed > 13 && Math.abs(this.steer) > 0.13
    if (this.nitro <= 0.001) this.exhausted = true
    if (this.nitro > 0.18) this.exhausted = false
    this.boosting = input.boost && !this.exhausted && !brake
    this.nitro = clamp(this.nitro + dt * (this.boosting ? -0.205 : this.drifting ? 0.29 : 0.012), 0, 1)
    const target = (this.boosting ? 335 : 285) / 3.6
    const thrust = this.boosting ? 31 : input.throttle * (20 - this.speed * 0.12)
    this.speed = clamp(
      this.speed + dt * (thrust - 2.5 - input.brake * 29 - (this.drifting ? 3.2 : 0)),
      0,
      Math.max(target, this.speed - 14 * dt),
    )
    this.slipAngle = damp(this.slipAngle, this.drifting ? this.steer * 0.52 : 0, this.drifting ? 6 : 9, dt)
    const push = curvature * this.speed ** 2 * 0.096
    const desired = this.steer * Math.min(this.speed * 0.48, this.drifting ? 10 : 12) + push
    this.lateralSpeed = damp(this.lateralSpeed, desired, this.drifting ? 4.4 : 9.5, dt)
    this.offset += this.lateralSpeed * dt
    this.hitWall = Math.abs(this.offset) > wall
    if (this.hitWall) {
      const side = Math.sign(this.offset)
      this.offset = side * wall
      this.lateralSpeed = -side * 2.9
      if (this.speed > 27) this.speed = Math.max(27, this.speed - (19 + Math.abs(this.steer) * 12) * dt)
    }
    const counter = this.steer * this.slipAngle < 0
    const travelYaw = this.speed > 1.5 ? Math.atan2(this.lateralSpeed, Math.max(this.speed, 16)) : 0
    const steerLead = (this.steer * (counter ? 0.34 : 0.14) * Math.min(this.speed, 75)) / 75
    const yawTarget = clamp(this.slipAngle + travelYaw * 0.9 + steerLead, -0.72, 0.72)
    this.yawRate += dt * (110 * (yawTarget - this.yaw) - 18.5 * this.yawRate)
    this.yaw += dt * this.yawRate
    this.distance += this.speed * dt * Math.cos(this.slipAngle * 0.64)
    return this
  }
}
