import test from 'node:test'
import assert from 'node:assert/strict'
import { PerspectiveCamera } from 'three'
import { ArcadeVehiclePhysics, ChaseCameraRig, TrackSpline, type VehicleInput } from '../src/index.ts'
const gas = { steer: 0, throttle: 1, brake: 0, drift: false, boost: false }
function run(car: ArcadeVehiclePhysics, frames: number, controls: Partial<VehicleInput> = {}) {
  for (let i = 0; i < frames; i++) car.update(1 / 60, { ...gas, ...controls })
  return car
}
test('fixed input replay is deterministic and gears respond to throttle and brake', () => {
  const car = run(new ArcadeVehiclePhysics(), 240)
  assert.deepEqual(car, run(new ArcadeVehiclePhysics(), 240))
  assert.ok(car.kph > 150 && car.gear > 3 && car.rpm <= 1)
  run(car, 180, { throttle: 0, brake: 1 })
  assert.equal(car.kph, 0)
  assert.equal(car.gear, 1)
})
test('drift charges nitro and counter-steer recovers body yaw', () => {
  const car = run(new ArcadeVehiclePhysics(), 120)
  car.nitro = 0.2
  run(car, 35, { steer: 1, drift: true })
  assert.ok(car.drifting && car.slipAngle > 0.4 && car.nitro > 0.3)
  const yaw = car.yaw
  run(car, 14, { steer: -1 })
  assert.ok(car.yaw < yaw)
  run(car, 70)
  assert.ok(Math.abs(car.yaw) < 0.01)
})
test('boost consumes charge and exhaustion locks out until recharge', () => {
  const car = run(new ArcadeVehiclePhysics(), 240, { boost: true })
  assert.ok(car.boosting && car.kph > 300 && car.nitro < 0.2)
  run(car, 70, { boost: true })
  assert.ok(!car.boosting && car.nitro < 0.02)
  run(car, 60, { steer: 1, drift: true })
  assert.ok(car.nitro > 0.18)
  run(car, 1, { boost: true })
  assert.ok(car.boosting)
})
test('wall glance reverses lateral velocity but preserves forward motion', () => {
  const car = run(new ArcadeVehiclePhysics(), 180)
  car.offset = 7.14
  car.lateralSpeed = 6
  run(car, 1)
  assert.ok(car.hitWall && car.lateralSpeed < 0 && car.speed > 27)
  run(car, 12)
  assert.ok(!car.hitWall && car.offset < 7.1)
})
test('road frames remain orthonormal and continuous through elevation and loop seam', () => {
  const road = new TrackSpline([
    { length: 30, elevation: 4 },
    { length: 50, curvature: 0.02, elevation: -4 },
  ])
  const a = road.sample(30 - 1e-6),
    b = road.sample(30 + 1e-6)
  assert.ok(a.position.distanceTo(b.position) < 3e-6)
  assert.ok(a.tangent.distanceTo(b.tangent) < 1e-6)
  const mid = road.sample(55)
  assert.ok(Math.abs(mid.tangent.dot(mid.normal)) < 1e-10)
  assert.equal(road.buildRoad().children.length, 3)
  const loop = new TrackSpline([{ length: Math.PI * 200, curvature: 0.01 }], true)
  assert.ok(loop.sample(-0.01).position.distanceTo(loop.sample(0.01).position) < 0.021)
})
test('chase rig cycles viewpoints and widens field of view on boost', () => {
  const camera = new PerspectiveCamera(54),
    rig = new ChaseCameraRig(),
    car = run(new ArcadeVehiclePhysics(), 90, { boost: true })
  const track = new TrackSpline([{ length: 300 }])
  rig.update(camera, track, car, 1 / 60)
  assert.ok(camera.fov > 54)
  rig.cycle()
  assert.equal(rig.mode, 'close')
  rig.cycle()
  assert.equal(rig.mode, 'hood')
})
