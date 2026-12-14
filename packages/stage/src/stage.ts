import * as T from 'three'
import { auditSceneGeometry, releaseObject3D } from './assets.ts'
export { releaseObject3D }

export interface EnvironmentOptions {
  sky?: number
  horizon?: number
  ground?: number
  intensity?: number
  exposure?: number
  toneMapping?: T.ToneMapping
}

export class Stage3D {
  readonly scene = new T.Scene()
  readonly camera = new T.PerspectiveCamera(60, 4 / 3, 0.12, 4900)
  readonly renderer: T.WebGLRenderer
  private width = 640
  private height = 480
  private crt = true
  private disposed = false
  private lastTextures = -1
  private vram = 0
  private envTarget?: T.WebGLRenderTarget
  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: false })
    this.renderer.outputColorSpace = T.SRGBColorSpace
    this.resize(640, 480)
  }
  /** Bake an offline procedural studio/sky IBL environment for smooth PS2-era PBR shading. */
  enableEnvironment(options: EnvironmentOptions = {}) {
    const {
      sky = 0x8ec5ff,
      horizon = 0xfff3de,
      ground = 0x3b3842,
      intensity = 0.85,
      exposure = 1.05,
      toneMapping = T.ACESFilmicToneMapping,
    } = options
    this.envTarget?.dispose()
    this.envTarget = undefined
    this.renderer.toneMapping = toneMapping
    this.renderer.toneMappingExposure = exposure
    const pmrem = new T.PMREMGenerator(this.renderer)
    const envScene = new T.Scene()
    const dome = new T.Mesh(
      new T.SphereGeometry(20, 24, 16),
      new T.ShaderMaterial({
        side: T.BackSide,
        uniforms: {
          uSky: { value: new T.Color(sky) },
          uHorizon: { value: new T.Color(horizon) },
          uGround: { value: new T.Color(ground) },
        },
        vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: `uniform vec3 uSky, uHorizon, uGround; varying vec3 vDir;
          void main(){
            float y = vDir.y;
            vec3 col = y >= 0.0
              ? mix(uHorizon, uSky, pow(clamp(y, 0.0, 1.0), 0.6))
              : mix(uHorizon, uGround, pow(clamp(-y, 0.0, 1.0), 0.55));
            float key = pow(max(0.0, dot(vDir, normalize(vec3(0.45, 0.65, 0.55)))), 18.0);
            float rim = pow(max(0.0, dot(vDir, normalize(vec3(-0.6, 0.35, -0.7)))), 12.0);
            col += vec3(1.0, 0.96, 0.88) * key * 1.15 + vec3(0.75, 0.88, 1.0) * rim * 0.45;
            gl_FragColor = vec4(col, 1.0);
          }`,
      }),
    )
    envScene.add(dome)
    this.envTarget = pmrem.fromScene(envScene, 0.03)
    this.scene.environment = this.envTarget.texture
    this.scene.environmentIntensity = intensity
    releaseObject3D(envScene)
    pmrem.dispose()
    return this.envTarget.texture
  }
  resize(width: number, height: number) {
    this.width = Math.max(1, width)
    this.height = Math.max(1, height)
    const scale = Math.min(globalThis.devicePixelRatio || 1, 1.75, 1920 / this.width, 1200 / this.height)
    this.renderer.setSize(this.crt ? 640 : this.width * scale, this.crt ? 480 : this.height * scale, false)
    this.camera.aspect = this.crt ? 4 / 3 : this.width / this.height
    this.camera.updateProjectionMatrix()
  }
  setCRTFilter(value: boolean) {
    this.crt = value
    this.resize(this.width, this.height)
  }
  render() {
    this.renderer.render(this.scene, this.camera)
  }
  /** Force a recount after swapping textures without changing their number. */
  getRenderStats(refresh = false) {
    const {
      render: { triangles, calls },
      memory: { geometries, textures },
    } = this.renderer.info
    if (refresh || textures !== this.lastTextures) {
      this.vram = auditSceneGeometry(this.scene).textureVramBytes
      this.lastTextures = textures
    }
    return { triangles, calls, geometries, textures, textureVramBytes: this.vram }
  }
  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.scene.environment = null
    this.envTarget?.dispose()
    this.envTarget = undefined
    releaseObject3D(this.scene)
    this.renderer.clear()
    this.renderer.resetState()
    this.renderer.dispose()
  }
}
