import type { MDeckGameInstance, MDeckGameHost } from '@mdeck/hal'

/** Orbit Tag: steer along an orbital rail, move between rails, and tag ten stars. */
export function createGame(): MDeckGameInstance {
  let host: MDeckGameHost, ctx: CanvasRenderingContext2D
  let paused = false,
    crt = true,
    width = 640,
    height = 480
  let angle = 0,
    radius = 112,
    score = 0,
    time = 0,
    best = Infinity
  const tau = 2 * Math.PI
  function point(a: number, r: number) {
    return [320 + Math.cos(a) * r, 250 + Math.sin(a) * r] as const
  }
  const player = () => point(angle, radius)
  const target = () => point(1.8 + score * 2.4, 72 + 40 * ((score + 1) % 3))
  function dot(x: number, y: number, r: number, color: string) {
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.arc(x, y, r, 0, tau)
    ctx.fill()
  }
  function resize(w: number, h: number) {
    width = w
    height = h
    ctx.canvas.width = crt ? 640 : Math.max(1, w)
    ctx.canvas.height = crt ? 480 : Math.max(1, h)
  }
  return {
    mount(canvas, _hud, h) {
      host = h
      ctx = canvas.getContext('2d')!
      const record = Number(h.save.read())
      if (record > 0) best = record
    },
    update(dt, input) {
      if (paused || score === 10) return
      time += dt
      angle += input.steer * dt * (input.boost ? 4.7 : 2.6)
      radius = Math.max(72, Math.min(152, radius - input.vertical * dt * 120))
      const [x, y] = player(),
        [tx, ty] = target()
      if (Math.hypot(x - tx, y - ty) < 21) {
        score++
        if (score === 10 && time < best) {
          best = time
          host.save.write(String(best))
        }
      }
      host.setTelemetry(`${score} / 10 STARS`)
    },
    render() {
      const { width: w, height: h } = ctx.canvas,
        scale = Math.min(w / 640, h / 480)
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.fillStyle = '#080d25'
      ctx.fillRect(0, 0, w, h)
      ctx.setTransform(scale, 0, 0, scale, (w - 640 * scale) / 2, (h - 480 * scale) / 2)
      for (let j = 1; j <= 160; j++) dot((j * 139) % 640, (j * j * 29) % 480, j % 3 ? 0.8 : 1.4, '#496495')
      for (const r of [72, 112, 152]) {
        ctx.strokeStyle = '#4665a1'
        ctx.lineWidth = 2
        ctx.beginPath()
        ctx.arc(320, 250, r, 0, tau)
        ctx.stroke()
      }
      dot(320, 250, 52, '#3930a1')
      dot(314, 244, 44, '#6359eb')
      if (score < 10) {
        dot(...target(), 16 + Math.sin(time * 6) * 2, '#fc7138')
        dot(...target(), 10, '#ffe18c')
      }
      for (let i = 6; i >= 0; i--) dot(...point(angle - i * 0.04, radius), 10 - i, '#30bedc')
      dot(...player(), 9, '#c4ffff')
      ctx.fillStyle = '#f1f6ff'
      ctx.textAlign = 'center'
      ctx.font = 'italic 900 26px system-ui'
      ctx.fillText(`ORBIT TAG   /   ${time.toFixed(2)} s`, 320, 53)
      ctx.fillText(score === 10 ? 'CLEAR' : `${score}/10`, 320, 258)
      ctx.font = 'bold 15px system-ui'
      ctx.fillStyle = '#a9caff'
      ctx.fillText(
        score === 10
          ? `BEST ${best.toFixed(2)} s   •   Restart to replay`
          : '← → Orbit     ↑ ↓ Change radius     A / Space Dash',
        320,
        448,
      )
    },
    resize,
    setCRTFilter(value) {
      crt = value
      resize(width, height)
    },
    setPaused(value) {
      paused = value
    },
    setMuted() {},
    dispose() {
      ctx?.clearRect(0, 0, 640, 480)
    },
  }
}
export default createGame
