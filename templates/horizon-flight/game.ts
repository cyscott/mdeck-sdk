import * as T from 'three'
import type { MDeckGameInstance, MDeckGameHost } from '@mdeck/hal'
import { SoundEngine } from '@mdeck/audio'
import {
  Stage3D,
  box,
  solid,
  lit,
  createAtmosphere,
  createHudOverlay,
  createResultScreen,
  formatClock,
} from '@mdeck/stage'
import { ArcadeFlightPhysics, SweptGateCourse } from '@mdeck/horizon'

export function createGame(): MDeckGameInstance {
  const gates = [
    [0, 66],
    [22, 80],
    [50, 96],
    [12, 101],
    [-28, 72],
    [-38, 53],
    [0, 66],
  ].map(([x, y], i) => ({
    center: new T.Vector3(x, y, -150 - i * 180),
    normal: new T.Vector3(0, 0, -1),
    radius: 22,
  }))
  const course = new SweptGateCourse(gates),
    body = new T.Group(),
    rings: T.Mesh[] = []
  let jet = new ArcadeFlightPhysics()
  let stage: Stage3D, host: MDeckGameHost, audio: SoundEngine, sky: ReturnType<typeof createAtmosphere>
  let hud: ReturnType<typeof createHudOverlay>, result: ReturnType<typeof createResultScreen>
  let paused = false,
    time = 0,
    cockpit = false
  return {
    mount(canvas, container, h) {
      host = h
      stage = new Stage3D(canvas)
      hud = createHudOverlay(container)
      result = createResultScreen(hud.root)
      audio = new SoundEngine(h.audioContext, { motor: 'jet' })
      const scene = stage.scene
      sky = createAtmosphere(scene, 'tropicalDay')
      scene.add(body)
      const white = solid(0xfafafa),
        red = solid(0xf43a1c)
      box(body, white, 1, 1, 6, 0, 0, 0)
      box(body, red, 9, 0.23, 1.25, 0, 0, 0.4)
      box(body, red, 0.25, 1.45, 1, 0, 0.75, 2.5)
      box(body, lit(0xffdb58), 0.75, 0.75, 0.2, 0, 0, 3)
      const ring = new T.TorusGeometry(23, 1, 8, 48),
        gold = lit(0xffbb16)
      for (const [i, gate] of gates.entries()) {
        const mesh = new T.Mesh(ring, gold)
        mesh.position.copy(gate.center)
        rings.push(mesh)
        scene.add(mesh)
        const rock = new T.Mesh(new T.ConeGeometry(85, 80 + i * 7, 9), solid(0x46ac73))
        rock.position.set(i % 2 ? 195 : -195, 0, gate.center.z)
        scene.add(rock)
      }
    },
    update(dt, input) {
      if (paused || course.complete) return
      time += dt
      if (input.cameraToggle) cockpit = !cockpit
      jet.update(dt, input)
      if (course.update(jet.previous, jet.position)) {
        rings[course.passed - 1].visible = false
        audio.chime()
      }
      const next = course.nextGate
      if (next && (jet.position.z < next.center.z - 5 || jet.position.distanceTo(next.center) > 320)) {
        // Re-enter on the last successful leg, never grant a missed ring.
        jet = new ArcadeFlightPhysics({ start: gates[course.passed - 1]?.center })
        time += 2
      }
      body.position.copy(jet.position)
      body.rotation.set(jet.pitch, jet.yaw, jet.roll, 'YXZ')
      body.visible = !cockpit
      const camera = stage.camera
      camera.position.copy(jet.position).addScaledVector(jet.forward, cockpit ? 1 : -16)
      camera.position.y += cockpit ? 0 : 4
      camera.rotation.set(
        jet.pitch - (cockpit ? 0 : 0.09),
        jet.yaw,
        cockpit ? jet.roll : jet.bank * 0.2,
        'YXZ',
      )
      sky(camera, time)
      const guide = course.guidance(jet.position, jet.yaw)
      const progress = `${course.passed}/${gates.length} RINGS`
      host.setTelemetry(progress)
      if (guide) {
        audio.update(jet.speed / 94, input.boost)
        hud.readout.textContent = `${progress}   ${formatClock(time)}   ${Math.round(guide.distance)} M   ${Math.abs(guide.lateral) < 10 ? '' : guide.lateral < 0 ? '◀' : '▶'} ${Math.abs(guide.vertical) < 10 ? '' : guide.vertical > 0 ? 'CLIMB' : 'DIVE'}\nArrows Fly   A Boost   B Roll   C View`
      } else {
        audio.stop()
        audio.chime()
        result.show(`COURSE CLEAR\n${formatClock(time)}`)
      }
    },
    render() {
      stage.render()
    },
    resize(w, h) {
      stage.resize(w, h)
    },
    setCRTFilter(v) {
      stage.setCRTFilter(v)
    },
    setPaused(v) {
      paused = v
      audio.setPaused(v)
    },
    setMuted(v) {
      audio.setMuted(v)
    },
    getRenderStats() {
      return stage.getRenderStats()
    },
    dispose() {
      audio?.dispose()
      stage?.dispose()
      hud?.dispose()
    },
  }
}
export default createGame
