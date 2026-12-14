import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import {
  auditSceneGeometry,
  createInstancedBatch,
  fitModel,
  loadGLB,
  releaseObject3D,
  CameraRail,
  DialogueRunner,
  ZoneTriggerSystem,
  formatClock,
  clamp,
  damp,
} from '../src/index.ts'

test('clock floors centiseconds and handles unset records', () => {
  assert.equal(formatClock(61.249), '01:01.24')
  assert.equal(formatClock(1.15), '00:01.15')
  assert.equal(formatClock(Infinity), '--:--.--')
  assert.equal(formatClock(-1), '00:00.00')
  assert.equal(clamp(12, 0, 2), 2)
  assert.ok(damp(0, 1, 10, 0.01) < 1)
})
test('zone boundaries emit a single enter and exit with rearm after reset', () => {
  const events: string[] = []
  const z = new ZoneTriggerSystem([
    {
      id: 'dock',
      center: new T.Vector3(),
      radius: 2,
      once: true,
      onEnter: () => events.push('enter'),
      onExit: () => events.push('exit'),
    },
  ])
  for (const x of [3, 2, 1, 0, 3, 4, 0]) z.update(new T.Vector3(x, 0, 0))
  assert.deepEqual(events, ['enter', 'exit'])
  z.reset()
  z.update(new T.Vector3())
  assert.equal(events.length, 3)
})
test('camera rail travels at constant arc speed across uneven legs and clamps endpoints', () => {
  const rail = new CameraRail([new T.Vector3(), new T.Vector3(1, 0, 0), new T.Vector3(1, 3, 0)])
  assert.deepEqual(rail.sample(0.5).toArray(), [1, 1, 0])
  assert.equal(rail.sample(-1).length(), 0)
  assert.equal(rail.sample(3).y, 3)
  assert.equal(rail.length, 4)
})
test('dialogue follows choices and ends cleanly', () => {
  const script = new DialogueRunner({
    start: {
      text: 'Go?',
      choices: [
        { label: 'yes', next: 'go' },
        { label: 'no', next: 'stay' },
      ],
    },
    go: { text: 'Goodbye' },
    stay: { text: 'Welcome', next: 'go' },
  })
  script.start('start')
  assert.throws(() => script.advance(3), RangeError)
  assert.equal(script.advance(1)?.text, 'Welcome')
  assert.equal(script.advance()?.text, 'Goodbye')
  assert.equal(script.advance(), undefined)
  assert.throws(() => script.start('missing'), RangeError)
})
test('scene audit counts indexed, nonindexed, instanced and partial draw geometry', () => {
  const root = new T.Scene(),
    box = new T.BoxGeometry(),
    map = new T.Texture(),
    mat = new T.MeshBasicMaterial({ map })
  root.add(new T.Mesh(box, mat))
  createInstancedBatch(root, box, mat, 3, (o, i) => {
    o.position.x = i
  })
  const plane = new T.PlaneGeometry().toNonIndexed()
  plane.setDrawRange(0, 3)
  root.add(new T.Mesh(plane, new T.MeshStandardMaterial({ map })))
  const r = auditSceneGeometry(root)
  assert.deepEqual(r, {
    triangles: 49,
    geometries: 2,
    materials: 2,
    textures: 1,
    drawables: 3,
    textureVramBytes: 0,
  })
  releaseObject3D(root)
})
test('disposal releases shared geometry and nested shader textures exactly once', () => {
  const scene = new T.Scene(),
    g = new T.BoxGeometry(),
    t = new T.Texture()
  const mat = new T.ShaderMaterial({ uniforms: { maps: { value: [t, t] } } })
  scene.add(new T.Mesh(g, mat), new T.Mesh(g, mat))
  let released = 0
  g.addEventListener('dispose', () => released++)
  t.addEventListener('dispose', () => released++)
  mat.addEventListener('dispose', () => released++)
  releaseObject3D(scene)
  releaseObject3D(scene)
  assert.equal(released, 3)
  assert.equal(scene.children.length, 0)
})
test('fitModel centers, grounds and scales to requested Z length', () => {
  const group = new T.Group()
  group.add(new T.Mesh(new T.BoxGeometry(1, 2, 3)))
  const model = fitModel(group, 6)
  const bounds = new T.Box3().setFromObject(model)
  assert.equal(bounds.min.y, 0)
  assert.equal(bounds.max.z, 3)
  releaseObject3D(model)
})

test('an already cancelled GLB never reaches the network or decoder', async () => {
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(loadGLB('local.glb', controller.signal), { name: 'AbortError' })
})
