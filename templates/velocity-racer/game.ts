import * as T from 'three'
import type { MDeckGameInstance, MDeckGameHost } from '@mdeck/hal'
import { SoundEngine } from '@mdeck/audio'
import {
  Stage3D,
  box,
  lit,
  solid,
  createAtmosphere,
  createHudOverlay,
  createResultScreen,
  formatClock,
  createInstancedBatch,
} from '@mdeck/stage'
import { TrackSpline, ArcadeVehiclePhysics, ChaseCameraRig } from '@mdeck/velocity'

export function createGame(): MDeckGameInstance {
  const straight = { length: 280 },
    bend = { length: Math.PI * 86, curvature: -1 / 86 }
  const track = new TrackSpline(
    [straight, bend, { ...straight, elevation: 5 }, { ...bend, elevation: -5 }],
    true,
  )
  const car = new ArcadeVehiclePhysics(),
    rig = new ChaseCameraRig(),
    body = new T.Group()
  let stage: Stage3D, host: MDeckGameHost, audio: SoundEngine, sky: ReturnType<typeof createAtmosphere>
  let hud: ReturnType<typeof createHudOverlay>, result: ReturnType<typeof createResultScreen>
  let paused = false,
    time = 0
  return {
    mount(canvas, container, h) {
      host = h
      stage = new Stage3D(canvas)
      hud = createHudOverlay(container)
      result = createResultScreen(hud.root)
      audio = new SoundEngine(h.audioContext, { motor: 'car' })
      const scene = stage.scene
      sky = createAtmosphere(scene, 'sunset', -8)
      scene.add(track.buildRoad(), body)
      box(body, solid(0x33ffff), 2, 0.62, 4, 0, 0.43, 0)
      box(body, solid(0x163064), 1.7, 0.45, 1.8, 0, 0.95, 0.2)
      box(body, lit(0xff3243), 1.8, 0.16, 0.08, 0, 0.54, 2)
      for (const x of [-0.95, 0.95])
        for (const z of [-1.22, 1.22]) box(body, solid(0x171127), 0.35, 0.65, 0.7, x, 0.34, z)
      createInstancedBatch(scene, new T.BoxGeometry(0.22, 1.5, 0.22), lit(0xffcb65), 220, (post, i) => {
        post.position.copy(
          track.sample((Math.floor(i / 2) * track.length) / 110, i % 2 ? 8.4 : -8.4, 0.75).position,
        )
      })
      createInstancedBatch(scene, new T.BoxGeometry(14, 1, 14), solid(0x493777), 64, (tower, i) => {
        tower.position.copy(track.sample((track.length * i) / 64, -52, 0).position)
        tower.scale.y = 30 + 35 * (1 + Math.sin(i * 14))
      })
      box(scene, lit(0xffecca), 16, 0.02, 0.65, 0, 0.015, 0)
    },
    update(dt, input) {
      if (paused || car.distance >= track.length) return
      if (input.cameraToggle) rig.cycle()
      time += dt
      car.update(dt, input, track.sample(car.distance).curvature)
      const pose = track.sample(car.distance, car.offset)
      body.position.copy(pose.position)
      body.rotation.set(Math.asin(pose.tangent.y), pose.yaw - car.yaw, 0, 'YXZ')
      body.visible = rig.mode !== 'hood'
      rig.update(stage.camera, track, car, dt)
      sky(stage.camera, time)
      audio.update(car.rpm, car.boosting, car.slipAngle)
      const speed = `${Math.round(car.kph)} KM/H  G${car.gear}`
      host.setTelemetry(speed)
      hud.readout.textContent = `${formatClock(time)}   ${speed}   N₂O ${Math.round(car.nitro * 100)}%\n↑ Drive   ← → Steer   A Boost   B Drift   C View`
      if (car.distance >= track.length) {
        audio.stop()
        audio.chime()
        const old = Number(host.save.read())
        const best = old > 0 ? Math.min(old, time) : time
        host.save.write(String(best))
        result.show(`LAP CLEAR\n${formatClock(time)}\nBEST ${formatClock(best)}`)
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
