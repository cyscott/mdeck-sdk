import * as T from 'three'
import type { MDeckGameInstance } from '@mdeck/hal'
import {
  Stage3D,
  mesh,
  lit,
  solid,
  createAtmosphere,
  createHudOverlay,
  createDialogueBox,
  ZoneTriggerSystem,
  DialogueRunner,
  createAdditiveHalo,
  createGlowMap,
} from '@mdeck/stage'

export function createGame(): MDeckGameInstance {
  const player = new T.Group(),
    beacon = new T.Vector3(0, 0, -5)
  const script = new DialogueRunner({
    signal: {
      text: 'Beacon 07  /  A signal is drifting in.\nA: Listen      B: Reply',
      choices: [
        { label: 'Listen', next: 'listen' },
        { label: 'Reply', next: 'reply' },
      ],
    },
    listen: { text: '“Follow the blue lights home.”   /   A: Close' },
    reply: { text: 'Your echo returns from a thousand shores.   /   A: Close' },
  })
  let stage: Stage3D, sky: ReturnType<typeof createAtmosphere>, hud: ReturnType<typeof createHudOverlay>
  let dialogue: ReturnType<typeof createDialogueBox>, crystal: T.Mesh
  let paused = false,
    time = 0,
    held = false
  const zones = new ZoneTriggerSystem([
    {
      id: 'beacon',
      center: beacon,
      radius: 3,
      onEnter() {
        dialogue.show(script.start('signal').text)
      },
      onExit() {
        dialogue.hide()
      },
    },
  ])
  return {
    mount(canvas, container) {
      stage = new Stage3D(canvas)
      hud = createHudOverlay(container)
      dialogue = createDialogueBox(hud.root)
      hud.readout.textContent = 'NIGHT RELAY   /   Walk to the beacon with the arrows'
      const scene = stage.scene
      sky = createAtmosphere(scene, 'midnight', -1)
      mesh(scene, new T.CylinderGeometry(12, 14, 4, 14), solid(0x789b95), 0, -2, 0)
      for (let i = 0; i < 17; i++) {
        const a = i * 2.4
        mesh(
          scene,
          new T.ConeGeometry(1, 3 + (i % 3), 5),
          solid(0x167966),
          10 * Math.sin(a),
          1.5,
          10 * Math.cos(a),
        )
      }
      crystal = mesh(scene, new T.OctahedronGeometry(1), lit(0x74ffff), 0, 2, -5)
      createAdditiveHalo(scene, createGlowMap(), 0x44ffff, 8, 0, 2, -5)
      const lamp = new T.PointLight(0x55ffff, 30, 9)
      lamp.position.set(0, 2, -5)
      scene.add(lamp)
      scene.add(player)
      player.position.z = 5
      mesh(player, new T.CapsuleGeometry(0.4, 0.7), solid(0xff9933), 0, 0.75, 0)
      mesh(player, new T.SphereGeometry(0.42), lit(0xfff6ce), 0, 1.52, 0)
    },
    update(dt, input) {
      if (paused) return
      time += dt
      const action = input.boost || input.drift
      if (action && !held && !dialogue.element.hidden) {
        const line = script.advance(input.drift && script.current?.choices ? 1 : 0)
        if (line) dialogue.show(line.text)
        else dialogue.hide()
      }
      held = action
      player.position.x += input.steer * dt * 5
      player.position.z += input.vertical * dt * 5
      player.position.clampLength(0, 9)
      zones.update(player.position)
      crystal.rotation.y = time
      crystal.position.y = 2 + Math.sin(time * 2) * 0.3
      stage.camera.position.set(player.position.x, 5, player.position.z + 8)
      stage.camera.lookAt(player.position.x, 1, player.position.z - 2)
      sky(stage.camera, time)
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
    },
    setMuted() {},
    getRenderStats() {
      return stage.getRenderStats()
    },
    dispose() {
      stage?.dispose()
      hud?.dispose()
    },
  }
}
export default createGame
