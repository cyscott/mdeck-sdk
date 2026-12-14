import test from 'node:test'
import assert from 'node:assert/strict'
import { Vector3 } from 'three'
import { ArcadeFlightPhysics, SweptGateCourse, OpenZoneManager, sweptGateIntersection } from '../src/index.ts'
const level = { vertical: 0, steer: 0, boost: false, drift: false }
const gate = (z: number) => ({ center: new Vector3(0, 0, z), normal: new Vector3(0, 0, -1), radius: 3 })
test('pitch, bank-to-turn yaw and afterburner alter world pose', () => {
  const jet = new ArcadeFlightPhysics()
  for (let i = 0; i < 30; i++) jet.update(1 / 60, { ...level, vertical: -1, steer: 1, boost: true })
  assert.ok(jet.pitch > 0 && jet.bank < 0 && jet.yaw < 0 && jet.speed > 80)
  assert.ok(jet.position.x > 0 && jet.position.y > 66 && jet.position.z < 0)
  assert.ok(Math.abs(jet.forward.length() - 1) < 1e-10)
})
test('barrel roll triggers on a fresh impulse only, and altitude is clamped', () => {
  const jet = new ArcadeFlightPhysics({ floor: 64, ceiling: 68 })
  for (let i = 0; i < 30; i++) jet.update(1 / 60, { ...level, drift: true, vertical: -1 })
  assert.ok(jet.spin > 3)
  assert.equal(jet.position.y, 68)
  for (let i = 0; i < 100; i++) jet.update(1 / 60, { ...level, drift: true, vertical: 1 })
  assert.equal(jet.position.y, 64)
  assert.equal(jet.spin, 0)
  jet.update(0.01, level)
  jet.update(0.01, { ...level, drift: true, steer: -1 })
  assert.ok(jet.spin < 0)
})
test('fast segment clears multiple gates in travel order without tunneling', () => {
  const course = new SweptGateCourse([gate(-40), gate(-500)])
  assert.equal(course.guidance(new Vector3())?.distance, 40)
  assert.equal(course.update(new Vector3(), new Vector3(0, 0, -1000)), 2)
  assert.ok(course.complete)
  assert.equal(course.guidance(new Vector3()), null)
  course.reset()
  assert.equal(course.passed, 0)
})
test('plane intersection accepts oblique hits and rejects reverse, parallel and near misses', () => {
  const g = gate(-10)
  assert.equal(sweptGateIntersection(new Vector3(-50, 0, 0), new Vector3(50, 0, -20), g), 0.5)
  assert.equal(sweptGateIntersection(new Vector3(0, 0, -20), new Vector3(), g), null)
  assert.equal(sweptGateIntersection(new Vector3(), new Vector3(1, 0, 0), g), null)
  assert.equal(sweptGateIntersection(new Vector3(3.01, 0, 0), new Vector3(3.01, 0, -20), g), null)
  const reverse = new SweptGateCourse([gate(-50), gate(-10)])
  assert.equal(reverse.update(new Vector3(), new Vector3(0, 0, -100)), 1)
})
test('open zones collect once, combine updraft and boost, and sample island slopes', () => {
  const sphere = { center: new Vector3(), radius: 5 }
  const zones = new OpenZoneManager({
    collectibles: [{ ...sphere, id: 'star' }],
    currents: [
      { ...sphere, velocity: new Vector3(0, 5, 0) },
      { ...sphere, velocity: new Vector3(0, 0, -9) },
    ],
    islands: [{ x: 0, z: 0, height: 20, radius: 10 }],
  })
  const sample = zones.update(new Vector3())
  assert.deepEqual(sample.collected, ['star'])
  assert.deepEqual(sample.current.toArray(), [0, 5, -9])
  assert.equal(sample.height, 20)
  assert.equal(zones.update(new Vector3()).collected.length, 0)
  assert.equal(zones.heightAt(5, 0), 10)
  assert.equal(zones.update(new Vector3(11, 0, 0)).current.length(), 0)
  zones.reset()
  assert.equal(zones.update(new Vector3()).collected.length, 1)
})
