import { createPreview } from './netPreview.ts'
import { createInputManager, type VirtualControl } from './input.ts'
import { createMCardPort, type MCardStorage } from './mcard.ts'
import { HardwareWatchdog } from './watchdog.ts'
import { MD01_LIMITS, MD01_SDK_VERSION } from './limits.ts'
import type { CartridgeSpec, MDeckGameFactory, MDeckGameInstance } from './types.ts'

export interface HarnessOptions {
  cartridge?: Partial<CartridgeSpec>
  storage?: MCardStorage
  crt?: boolean
  muted?: boolean
}

/** Local, trusted development host. Not a security boundary for untrusted games. */
export function mountDevHarness(root: HTMLElement, factory: MDeckGameFactory, options: HarnessOptions = {}) {
  const cartridge: CartridgeSpec = {
    id: 'dev',
    catalogNo: 'DEV-01',
    title: 'Development cartridge',
    subtitle: '',
    genre: '',
    category: '',
    players: '1',
    creator: 'Local',
    releaseYear: '2026',
    description: '',
    controlsSummary: [],
    coverArtUrl: '',
    shellHex: '#223355',
    shellAttenuationHex: '#111122',
    shellTransmission: 0,
    shellRoughness: 0.5,
    pcbHex: '#338855',
    accentHex: '#55eeff',
    sdkRequired: MD01_SDK_VERSION,
    compatible: true,
    saveSchema: 1,
    ...options.cartridge,
  }
  const save = createMCardPort(`${cartridge.id}:${cartridge.saveSchema}`, options.storage)
  const panel = document.createElement('section')
  panel.className = 'md01-kit'
  panel.innerHTML = `<style>
  .md01-kit{max-width:1000px;margin:auto;background:#101426;color:#b8d8ff;font:13px/1.6 monospace;padding:12px;border-top:3px solid #54eaff}
  .md01-kit header,.md01-kit nav{display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin:5px 0}
  .md01-kit b{margin-right:auto;color:white;letter-spacing:.1em}
  .md01-kit button{background:#242e52;color:white;border:1px solid #43516f;padding:.55em .85em;touch-action:none;user-select:none}
  .md01-kit button:active,.md01-kit button[aria-pressed=true]{background:#53f1fa;color:#0a1430}
  .md01-view{position:relative;margin:auto;aspect-ratio:4/3;width:min(100%,86vh);background:#040617;overflow:hidden}
  .md01-view canvas,.md01-view>div{position:absolute;inset:0;width:100%;height:100%}
  .md01-view.crt:after{content:'';position:absolute;inset:0;pointer-events:none;background:repeating-linear-gradient(#08041526 0 1px,transparent 1px 3px);box-shadow:inset 0 0 4em #05052166}
  .md01-view:not(.crt){width:100%;aspect-ratio:16/9}
  .md01-kit output{color:#6fffe4}.md01-kit pre{white-space:pre-wrap;overflow-wrap:anywhere;max-height:10em;overflow:auto}
  </style><header><b></b><span></span></header><div class="md01-view"></div><output></output><nav></nav><nav></nav>
  <details><summary>MCARD / SLOT 01</summary><pre></pre></details>`
  root.replaceChildren(panel)
  const view = panel.querySelector<HTMLElement>('.md01-view')!
  const status = panel.querySelector('span')!,
    bar = panel.querySelector('output')!
  const [controls, pad] = panel.querySelectorAll('nav')
  panel.querySelector('b')!.textContent = `MD–01  /  ${cartridge.title}`
  const events = new AbortController()
  const { signal } = events
  let audio: AudioContext | null = null
  try {
    audio = new AudioContext()
  } catch {
    /* Silent development environment. */
  }
  const unlock = () => {
    if (audio?.state === 'suspended') void audio.resume()
  }
  panel.addEventListener('pointerdown', unlock, { signal })
  window.addEventListener('keydown', unlock, { signal })
  let paused = false,
    muted = options.muted ?? false,
    crt = options.crt ?? true
  let game: MDeckGameInstance | undefined,
    running = false,
    last = 0,
    frame = 0
  let watchdog = new HardwareWatchdog()
  const input = createInputManager(() => running)
  function button(parent: HTMLElement, label: string, action?: () => void) {
    const el = document.createElement('button')
    el.type = 'button'
    el.textContent = label
    if (action) el.addEventListener('click', action, { signal })
    parent.append(el)
    return el
  }
  const pauseButton = button(controls, 'Pause', () => pause(!paused))
  button(controls, 'Restart', () => void restart())
  button(controls, 'Eject', eject)
  const crtButton = button(controls, 'CRT 640×480', () => {
    crt = !crt
    applyDisplay()
  })
  button(controls, 'Unlock audio', unlock)
  const muteButton = button(controls, 'Mute', () => {
    muted = !muted
    muteButton.setAttribute('aria-pressed', String(muted))
    if (running) game?.setMuted(muted)
  })
  muteButton.setAttribute('aria-pressed', String(muted))
  const buttons: Record<VirtualControl, string> = {
    left: '◀',
    up: '▲',
    down: '▼',
    right: '▶',
    boost: 'A',
    drift: 'B',
    camera: 'C',
    extra: 'D',
    menu: 'M',
  }
  for (const key of Object.keys(buttons) as VirtualControl[]) {
    const el = button(pad, buttons[key])
    el.addEventListener(
      'pointerdown',
      (e) => {
        el.setPointerCapture(e.pointerId)
        input.setVirtualControl(key, true)
      },
      { signal },
    )
    el.addEventListener('lostpointercapture', () => input.setVirtualControl(key, false), { signal })
  }
  const details = panel.querySelector('details')!
  let inspected: string | null | undefined
  function inspect() {
    const raw = save.read()
    if (inspected === raw) return
    inspected = raw
    panel.querySelector('pre')!.textContent =
      `${new TextEncoder().encode(raw ?? '').length} / ${MD01_LIMITS.maxSaveBytes} bytes\n${raw ?? '(empty)'}`
  }
  details.addEventListener('toggle', inspect, { signal })
  button(details, 'Clear slot', () => {
    save.clear()
    inspect()
  })
  function resize() {
    if (!running) return
    game?.resize(view.clientWidth, view.clientHeight)
    if (paused) game?.render()
  }
  const observer = new ResizeObserver(resize)
  observer.observe(view)
  function applyDisplay() {
    view.classList.toggle('crt', crt)
    crtButton.setAttribute('aria-pressed', String(crt))
    if (running) game?.setCRTFilter(crt)
    resize()
  }
  function pause(value: boolean) {
    if (!running || paused === value) return
    paused = value
    last = 0
    pauseButton.textContent = value ? 'Resume' : 'Pause'
    game?.setPaused(value)
  }
  let broker = createPreview(cartridge.id), auto = false
  const link = button(controls, 'MD-Link · Local', () => {
    if (!running) return
    if (broker.snapshot().roomCode) return broker.leaveRoom()
    const code = prompt('Local preview room (blank to create)')
    if (code === null) return
    if (!code.trim()) broker.createRoom()
    else if (!broker.joinRoom(code)) status.textContent = 'Expected 4–8 letters or digits'
  })
  link.hidden = true
  window.addEventListener('blur', () => {
    input.reset()
    if (!broker.snapshot().roomCode) pause(true)
  }, { signal })
  window.addEventListener('pagehide', () => broker.leaveRoom(), { signal })
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && !paused) { auto = !!broker.snapshot().roomCode; pause(true) }
    else if (!document.hidden && auto) { auto = false; pause(false) }
  }, { signal })
  function eject() {
    broker.dispose()
    link.hidden = true
    auto = false
    cancelAnimationFrame(frame)
    const previous = game
    game = undefined
    running = paused = false
    last = 0
    pauseButton.textContent = 'Pause'
    input.reset()
    try {
      previous?.dispose()
    } finally {
      view.replaceChildren()
      bar.textContent = 'EJECTED'
      status.textContent = ''
    }
  }
  function fail(error: unknown) {
    eject()
    bar.textContent = String(error)
    console.error(error)
  }
  function tick(now: number) {
    const active = game
    if (!running || !active) return
    try {
      const state = input.sample()
      if (state.pausePressed) pause(!paused)
      if (active !== game) return
      if (!paused) {
        const wall = last ? (now - last) / 1000 : 1 / MD01_LIMITS.targetFps
        last = now
        active.update(Math.max(0, Math.min(wall, MD01_LIMITS.maxDeltaSeconds)), state)
        if (active !== game) return
        active.render()
        if (active !== game) return
        watchdog.recordFrame(wall, active.getRenderStats?.())
        bar.textContent = watchdog.telemetry()
        if (details.open) inspect()
      }
      frame = requestAnimationFrame(tick)
    } catch (error) {
      fail(error)
    }
  }
  async function restart() {
    if (signal.aborted) return
    eject()
    watchdog = new HardwareWatchdog()
    const canvas = document.createElement('canvas'),
      hud = document.createElement('div')
    canvas.width = MD01_LIMITS.displayWidth
    canvas.height = MD01_LIMITS.displayHeight
    view.append(canvas, hud)
    applyDisplay()
    bar.textContent = 'BOOTING…'
    let active: MDeckGameInstance
    try {
      active = game = factory()
    } catch (error) {
      fail(error)
      return
    }
    try {
      broker = createPreview(cartridge.id, cartridge.multiplayer?.maxPlayers)
      link.textContent = 'MD-Link · Local'
      broker.port.on('status', s => {
        link.textContent = s.roomCode ? `${s.roomCode} · ${s.status} · ${s.peers.length + 1} · Leave` : 'MD-Link · Local'
      })
      await active.mount(canvas, hud, {
        cartridge, net: broker.port,
        save,
        audioContext: audio,
        isMuted: () => muted,
        isCRTEnabled: () => crt,
        setTelemetry: (text) => {
          if (game === active) status.textContent = text
        },
        requestPause: () => {
          if (game === active) pause(true)
        },
        requestEject: () => {
          if (game === active) eject()
        },
      })
      if (game !== active) return
      running = true
      link.hidden = !broker.port.available
      active.setMuted(muted)
      active.setPaused(false)
      applyDisplay()
      frame = requestAnimationFrame(tick)
    } catch (error) {
      if (game === active) fail(error)
    }
  }
  const ready = restart()
  return {
    ready,
    restart,
    eject,
    pause: () => pause(true),
    resume: () => pause(false),
    snapshot: () => watchdog.snapshot(),
    dispose() {
      events.abort()
      observer.disconnect()
      input.dispose()
      try {
        eject()
      } finally {
        panel.remove()
        void audio?.close()
        audio = null
      }
    },
  }
}
