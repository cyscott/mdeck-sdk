import { interpolatePose, type MDeckGameInstance, type MDeckNetPort, type MDeckNetPose } from '@mdeck/hal'

/** Touch each flower before the petals fade. Anyone nearby keeps it lit. */
export function createGame(): MDeckGameInstance {
  let net: MDeckNetPort, ctx: CanvasRenderingContext2D
  let paused = false, crt = true, width = 640, height = 480, cooldown = 0, clears = 0
  const me = { x: 320, y: 240, z: 0 }
  let friends = new Map<string, MDeckNetPose>()
  const flowers = Array.from({ length: 6 }, (_, i) => ({
    x: 320 + 214 * Math.cos(i * Math.PI / 3), y: 240 + 154 * Math.sin(i * Math.PI / 3), light: 0,
  }))
  function resize(w: number, h: number) {
    width = w; height = h
    ctx.canvas.width = crt ? 640 : Math.max(1, w)
    ctx.canvas.height = crt ? 480 : Math.max(1, h)
  }
  function dot(x: number, y: number, radius: number, color: string) {
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.arc(x, y, radius, 0, Math.PI * 2)
    ctx.fill()
  }
  function sync(dt: number) {
    if (!net.connected) { friends.clear(); cooldown = 0; return }
    cooldown -= dt
    if (cooldown <= 0) {
      net.sendState({ x: me.x, y: me.y })
      cooldown = 1 / net.limits.maxHz
    }
    // Read the current snapshot, including late joins and resumption after pause.
    const next = new Map<string, MDeckNetPose>()
    for (const { id, state } of net.peers) {
      const { x, y } = state ?? {}
      if (typeof x !== 'number' || typeof y !== 'number' || !(x >= 12 && x <= 628 && y >= 70 && y <= 410)) continue
      next.set(id, interpolatePose(friends.get(id), { x, y, z: 0 }, 1 - Math.exp(-18 * dt)))
    }
    friends = next
  }
  return {
    mount(canvas, _hud, host) {
      net = host.net
      ctx = canvas.getContext('2d')!
    },
    update(dt, input) {
      if (paused) return
      const step = dt * (input.boost ? 360 : 220) / Math.max(1, Math.hypot(input.steer, input.vertical))
      me.x = Math.max(12, Math.min(628, me.x + step * input.steer))
      me.y = Math.max(70, Math.min(410, me.y + step * input.vertical))
      sync(dt)
      // Local practice score, not an authoritative shared leaderboard.
      const team = [me, ...friends.values()]
      for (const f of flowers) {
        const touched = team.some(p => Math.hypot(p.x - f.x, p.y - f.y) < 32)
        f.light = touched ? 8 : Math.max(0, f.light - dt)
      }
      if (flowers.every(f => f.light > 0)) {
        clears++
        for (const f of flowers) f.light = 0
      }
    },
    render() {
      const { width: w, height: h } = ctx.canvas
      const scale = Math.min(w / 640, h / 480)
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.fillStyle = '#101737'; ctx.fillRect(0, 0, w, h)
      ctx.setTransform(scale, 0, 0, scale, (w - scale * 640) / 2, (h - scale * 480) / 2)
      for (const f of flowers) {
        for (let i = 0; i < 6; i++) {
          const a = i * Math.PI / 3
          dot(f.x + Math.cos(a) * 16, f.y + Math.sin(a) * 16, f.light ? 10 : 5, f.light ? '#ffc64d' : '#7184bf')
        }
        dot(f.x, f.y, 11, '#101737')
        if (f.light) dot(f.x, f.y, f.light, '#fff')
      }
      for (const p of friends.values()) dot(p.x, p.y, 11, '#fa85ca')
      dot(me.x, me.y, 12, '#66ffe6'); dot(me.x, me.y, 6, '#101737')
      ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.font = 'bold 20px monospace'
      const status = net.connected ? `LINK ×${net.peers.length + 1}` : 'SOLO'
      ctx.fillText(`SIGNAL GARDEN   /   ${status}   /   CLEARS ${clears}`, 320, 44)
      ctx.font = 'bold 16px monospace'
      ctx.fillText('Light all six before they fade!   Move: arrows   Dash: A', 320, 450)
    },
    resize,
    setPaused(value) { paused = value },
    setCRTFilter(value) { crt = value; resize(width, height) },
    setMuted() {},
    dispose() { friends.clear(); ctx?.clearRect(0, 0, 640, 480) },
  }
}
export default createGame
