import type { MDeckInputState } from './types.ts'

const bindings = {
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  up: ['KeyW', 'ArrowUp'],
  down: ['KeyS', 'ArrowDown'],
  boost: ['Space', 'Enter', 'NumpadEnter'],
  drift: ['ShiftLeft', 'ShiftRight'],
  camera: ['KeyC'],
  extra: ['KeyX'],
  menu: ['Escape', 'KeyM'],
}
export type VirtualControl = keyof typeof bindings
const mapped = new Set(Object.values(bindings).flat())
export const MD_PAD_DEADZONE = 0.13
export function applyDeadzone(value: number) {
  const n = Math.abs(value)
  return n <= MD_PAD_DEADZONE
    ? 0
    : Math.sign(value) * Math.min(1, (n - MD_PAD_DEADZONE) / (1 - MD_PAD_DEADZONE))
}
export function radialDeadzone(x: number, y: number): [number, number] {
  const r = Math.hypot(x, y)
  const scale = r && applyDeadzone(r) / r
  return scale ? [x * scale, y * scale] : [0, 0]
}
function firstPad() {
  try {
    return globalThis.navigator?.getGamepads?.().find((p) => p?.connected)
  } catch {
    return null
  } // Gamepad access may be denied by the embedding policy.
}
export function createInputManager(
  isPlaying = () => false,
  readPad: () => Gamepad | null | undefined = firstPad,
) {
  const keys = new Set<string>()
  const touch = new Set<VirtualControl>()
  const held = (name: VirtualControl) => touch.has(name) || bindings[name].some((k) => keys.has(k))
  let listening = false
  let cameraEdge = false,
    menuEdge = false,
    camera = false,
    menu = false
  let padCamera = false,
    padMenu = false
  // Track changes at event time too: press/release between two frames must survive.
  function latch() {
    const nextCamera = held('camera') || padCamera,
      nextMenu = held('menu') || padMenu
    cameraEdge ||= nextCamera && !camera
    menuEdge ||= nextMenu && !menu
    camera = nextCamera
    menu = nextMenu
  }
  function keyDown(e: KeyboardEvent) {
    if (e.metaKey || e.ctrlKey || e.altKey || !mapped.has(e.code)) return
    if (
      typeof HTMLElement !== 'undefined' &&
      e.target instanceof HTMLElement &&
      (e.target.isContentEditable || e.target.matches('input,textarea,select'))
    )
      return
    if (isPlaying()) e.preventDefault()
    if (!e.repeat) {
      keys.add(e.code)
      latch()
    }
  }
  function keyUp(e: KeyboardEvent) {
    keys.delete(e.code)
    latch()
  }
  function setVirtualControl(name: VirtualControl, pressed: boolean) {
    if (pressed) touch.add(name)
    else touch.delete(name)
    latch()
  }
  function reset() {
    keys.clear()
    touch.clear()
    cameraEdge = menuEdge = camera = menu = padCamera = padMenu = false
  }
  function listen() {
    if (listening || typeof window === 'undefined') return
    listening = true
    window.addEventListener('keydown', keyDown)
    window.addEventListener('keyup', keyUp)
    window.addEventListener('blur', reset)
  }
  function dispose() {
    if (listening) {
      window.removeEventListener('keydown', keyDown)
      window.removeEventListener('keyup', keyUp)
      window.removeEventListener('blur', reset)
      listening = false
    }
    reset()
  }
  function sample(consume = true): MDeckInputState {
    const pad = readPad()
    const rawAxes = Array.from(pad?.axes ?? [])
    const rawButtons = Array.from(pad?.buttons ?? [], (b) => b.pressed)
    const rawButtonValues = pad?.buttons.map((b) => b.value ?? Number(b.pressed))
    padCamera = !!rawButtons[3]
    padMenu = !!rawButtons[9] || !!rawButtons[16]
    latch()
    const [x, y] = radialDeadzone(rawAxes[0] ?? 0, rawAxes[1] ?? 0)
    const down = (name: VirtualControl, n: number) => held(name) || !!rawButtons[n]
    const steer = +down('right', 15) - +down('left', 14) || x
    const vertical = +down('down', 13) - +down('up', 12) || y
    const a = down('boost', 0),
      b = down('drift', 1),
      d = down('extra', 2)
    const cameraToggle = cameraEdge,
      pausePressed = menuEdge
    if (consume) cameraEdge = menuEdge = false
    return {
      steer,
      vertical,
      throttle: Math.max(-vertical, applyDeadzone(rawButtonValues?.[7] ?? 0)),
      brake: Math.max(vertical, applyDeadzone(rawButtonValues?.[6] ?? 0)),
      boost: a,
      drift: b,
      cameraToggle,
      pausePressed,
      gamepadConnected: !!pad,
      gamepadName: pad?.id ?? '',
      rawAxes,
      rawButtons,
      rawButtonValues,
      buttons: {
        a,
        b,
        c: camera,
        d,
        m: menu,
        left: steer < 0,
        right: steer > 0,
        up: vertical < 0,
        down: vertical > 0,
      },
    }
  }
  listen()
  return { listen, sample, setVirtualControl, reset, dispose }
}
