import { MathUtils, type PerspectiveCamera } from 'three'
import type { TrackSpline } from './spline.ts'
import type { ArcadeVehiclePhysics } from './vehicle.ts'

export class ChaseCameraRig {
  mode: 'chase' | 'close' | 'hood' = 'chase'
  private lag = 0
  cycle() {
    this.mode = this.mode === 'chase' ? 'close' : this.mode === 'close' ? 'hood' : 'chase'
  }
  update(camera: PerspectiveCamera, track: TrackSpline, car: ArcadeVehiclePhysics, dt: number) {
    const hood = this.mode === 'hood',
      close = this.mode === 'close'
    this.lag = MathUtils.damp(this.lag, -car.yaw * 3.1 - car.lateralSpeed * 0.08, 4.8, dt)
    const back = hood ? -0.94 : close ? 5.9 : 6.7
    const height = hood ? 1.18 : close ? 1.53 : 2.65
    const here = track.sample(car.distance - back, car.offset + (hood ? 0 : this.lag), height)
    camera.position.copy(here.position)
    if (!track.closed && car.distance < back)
      camera.position.addScaledVector(here.tangent, car.distance - back)
    const target = track.sample(
      car.distance + (hood ? 26 : 12),
      car.offset * 0.78 + car.yaw * 3.6 + car.steer * 0.9,
      hood ? 0.81 : 0.5,
    )
    camera.lookAt(target.position)
    camera.rotateZ(car.yaw * 0.055)
    camera.fov = MathUtils.damp(
      camera.fov,
      (close ? 62 : 54) + (car.speed / 93) * 6 + (car.boosting ? 11 : 0),
      7,
      dt,
    )
    camera.updateProjectionMatrix()
  }
}
