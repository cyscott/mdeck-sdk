// Scene construction and ownership. Local forward is -Z.
import * as T from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'

export const TAU = Math.PI * 2
export const damp = T.MathUtils.damp
export const clamp = T.MathUtils.clamp
export const solid = (color: number) => new T.MeshStandardMaterial({ color, roughness: 0.64 })
export const lit = (color: number) => new T.MeshBasicMaterial({ color })
export function mesh(parent: T.Object3D, shape: T.BufferGeometry, material: T.Material, x = 0, y = 0, z = 0) {
  const item = new T.Mesh(shape, material)
  item.position.set(x, y, z)
  parent.add(item)
  return item
}
export function box(
  parent: T.Object3D,
  material: T.Material,
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
) {
  return mesh(parent, new T.BoxGeometry(w, h, d), material, x, y, z)
}
export function createInstancedBatch(
  parent: T.Object3D,
  geometry: T.BufferGeometry,
  material: T.Material,
  count: number,
  place: (dummy: T.Object3D, i: number) => void,
) {
  const batch = new T.InstancedMesh(geometry, material, count)
  const dummy = new T.Object3D()
  for (let i = 0; i < count; i++) {
    dummy.position.setScalar(0)
    dummy.quaternion.identity()
    dummy.scale.setScalar(1)
    place(dummy, i)
    dummy.updateMatrix()
    batch.setMatrixAt(i, dummy.matrix)
  }
  parent.add(batch)
  return batch
}
export function createCanvasTexture(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  draw(canvas.getContext('2d')!)
  const map = new T.CanvasTexture(canvas)
  map.colorSpace = T.SRGBColorSpace
  map.anisotropy = 4
  return map
}
export function createGlowMap() {
  return createCanvasTexture(128, 128, (c) => {
    const g = c.createRadialGradient(64, 64, 0, 64, 64, 64)
    g.addColorStop(0, '#ffffffff')
    g.addColorStop(0.22, '#ffffff88')
    g.addColorStop(0.6, '#ffffff21')
    g.addColorStop(1, '#ffffff00')
    c.fillStyle = g
    c.fillRect(0, 0, 128, 128)
  })
}
export function createAdditiveHalo(
  parent: T.Object3D,
  map: T.Texture,
  color: number,
  size: number,
  x: number,
  y: number,
  z: number,
) {
  const sprite = new T.Sprite(
    new T.SpriteMaterial({ map, blending: T.AdditiveBlending, transparent: true, depthWrite: false, color }),
  )
  sprite.scale.setScalar(size)
  sprite.position.set(x, y, z)
  parent.add(sprite)
  return sprite
}
export function fitModel(root: T.Group, length: number, ground = true, flip = false) {
  const anchor = new T.Group()
  anchor.add(root)
  if (flip) root.rotateY(Math.PI)
  const bounds = new T.Box3().setFromObject(root)
  const center = bounds.getCenter(new T.Vector3())
  if (ground) center.y = bounds.min.y
  root.position.sub(center)
  anchor.scale.setScalar(length / Math.max(0.001, bounds.max.z - bounds.min.z))
  return anchor
}

export function fitHeight(root: T.Object3D, height: number, ground = true, flip = false) {
  const anchor = new T.Group()
  anchor.add(root)
  if (flip) root.rotateY(Math.PI)
  const bounds = new T.Box3().setFromObject(root)
  const center = bounds.getCenter(new T.Vector3())
  if (ground) center.y = bounds.min.y
  root.position.sub(center)
  anchor.scale.setScalar(height / Math.max(0.001, bounds.max.y - bounds.min.y))
  return anchor
}

/** Load a self-contained GLB including AnimationClips. Abort also releases late decoder results. */
export async function loadGLTF(url: string, signal?: AbortSignal) {
  signal?.throwIfAborted()
  const response = await fetch(url, { signal })
  if (!response.ok) throw new Error(`GLB: ${response.status}`)
  const data = await response.arrayBuffer()
  signal?.throwIfAborted()
  const gltf = await new GLTFLoader().parseAsync(data, '')
  if (signal?.aborted || new T.Box3().setFromObject(gltf.scene).isEmpty()) {
    releaseObject3D(gltf.scene)
    signal?.throwIfAborted()
    throw new Error('Empty GLB')
  }
  gltf.scene.traverse((o) => {
    if (!(o instanceof T.Mesh)) return
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      const mat = m as T.MeshStandardMaterial
      if (mat?.map) mat.map.anisotropy = 4
      if (mat?.normalMap) mat.normalMap.anisotropy = 4
      if (mat?.roughnessMap) mat.roughnessMap.anisotropy = 4
    }
  })
  return { scene: gltf.scene, animations: gltf.animations ?? [] }
}

/** Load a self-contained GLB. Abort also releases late decoder results. */
export async function loadGLB(url: string, signal?: AbortSignal) {
  const { scene } = await loadGLTF(url, signal)
  return scene
}

function resources(root: T.Object3D) {
  const materials = new Set<T.Material>(),
    geometries = new Set<T.BufferGeometry>(),
    textures = new Set<T.Texture>()
  const skeletons = new Set<T.Skeleton>(),
    batches = new Set<T.InstancedMesh>(),
    shadows = new Set<T.LightShadow>()
  let triangles = 0,
    drawables = 0
  root.traverse((o) => {
    if (o instanceof T.Scene) {
      if (o.background instanceof T.Texture) textures.add(o.background)
      if (o.environment) textures.add(o.environment)
      if (o.overrideMaterial) materials.add(o.overrideMaterial)
    }
    if (o instanceof T.DirectionalLight || o instanceof T.PointLight || o instanceof T.SpotLight)
      shadows.add(o.shadow)
    if (o instanceof T.SkinnedMesh) skeletons.add(o.skeleton)
    if (o instanceof T.InstancedMesh) batches.add(o)
    if (o instanceof T.Mesh || o instanceof T.Line || o instanceof T.Points || o instanceof T.Sprite) {
      drawables++
      const g = o.geometry
      geometries.add(g)
      if (o instanceof T.Mesh || o instanceof T.Sprite) {
        const count = g.index?.count ?? g.attributes.position?.count ?? 0
        const n = Math.max(0, Math.min(g.drawRange.count, count - g.drawRange.start))
        triangles += Math.floor(n / 3) * (o instanceof T.InstancedMesh ? o.count : 1)
      }
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) materials.add(m)
      if (o.customDepthMaterial) materials.add(o.customDepthMaterial)
      if (o.customDistanceMaterial) materials.add(o.customDistanceMaterial)
    }
  })
  const seen = new Set<object>()
  function collect(value: unknown) {
    if (value instanceof T.Texture) textures.add(value)
    else if (
      value &&
      typeof value === 'object' &&
      !seen.has(value) &&
      (Array.isArray(value) || Object.getPrototypeOf(value) === Object.prototype)
    ) {
      seen.add(value)
      for (const item of Object.values(value)) collect(item)
    }
  }
  for (const m of materials) {
    for (const value of Object.values(m)) if (value instanceof T.Texture) textures.add(value)
    if (m instanceof T.ShaderMaterial) for (const uniform of Object.values(m.uniforms)) collect(uniform.value)
  }
  return { materials, geometries, textures, skeletons, batches, shadows, triangles, drawables }
}

/** Whole subtree including invisible objects. Renderer stats measure visible work instead. */
export function auditSceneGeometry(root: T.Object3D) {
  const r = resources(root)
  let textureVramBytes = 0
  for (const texture of r.textures) {
    const images = Array.isArray(texture.image) ? texture.image : [texture.image]
    for (const image of images)
      if (image?.width && image.height) {
        textureVramBytes += Math.ceil(image.width * image.height * 4 * (texture.generateMipmaps ? 4 / 3 : 1))
      }
  }
  return {
    triangles: r.triangles,
    drawables: r.drawables,
    geometries: r.geometries.size,
    materials: r.materials.size,
    textures: r.textures.size,
    textureVramBytes,
  }
}

/** The subtree must own its resources. Shared resources within it are freed once. */
export function releaseObject3D(root: T.Object3D) {
  const r = resources(root)
  for (const group of [r.batches, r.skeletons, r.shadows, r.materials, r.geometries])
    for (const obj of group) obj.dispose()
  const bitmaps = new Set<ImageBitmap>()
  for (const map of r.textures) {
    map.dispose()
    for (const image of Array.isArray(map.image) ? map.image : [map.image]) {
      if (typeof ImageBitmap !== 'undefined' && image instanceof ImageBitmap) bitmaps.add(image)
    }
  }
  for (const bitmap of bitmaps) bitmap.close()
  root.removeFromParent()
  root.clear()
  if (root instanceof T.Scene) root.background = root.environment = root.overrideMaterial = null
}
