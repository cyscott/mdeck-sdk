export function formatClock(seconds: number) {
  if (!Number.isFinite(seconds)) return '--:--.--'
  const ms = Math.floor(Math.max(0, seconds) * 100 + 1e-8)
  return `${String(Math.floor(ms / 6000)).padStart(2, '0')}:${((ms % 6000) / 100).toFixed(2).padStart(5, '0')}`
}

/** The provided container is the only DOM surface this overlay owns. */
export function createHudOverlay(container: HTMLElement) {
  const root = document.createElement('div')
  root.style.cssText =
    'position:absolute;inset:0;container-type:size;overflow:hidden;pointer-events:none;color:white;text-shadow:0 2px 3px #05071e;font-variant-numeric:tabular-nums'
  const readout = document.createElement('div')
  readout.style.cssText =
    'position:absolute;top:5%;left:5%;right:5%;font:italic 900 min(2.6cqw,4cqh)/1.3 system-ui;white-space:pre-wrap;letter-spacing:.04em'
  root.append(readout)
  container.append(root)
  return { root, readout, dispose: () => root.remove() }
}
function panel(root: HTMLElement, style: string) {
  const el = document.createElement('div')
  el.style.cssText = `position:absolute;text-align:center;white-space:pre-line;${style}`
  el.hidden = true
  root.append(el)
  return {
    element: el,
    show(text: string) {
      el.textContent = text
      el.hidden = false
    },
    hide() {
      el.hidden = true
    },
    dispose() {
      el.remove()
    },
  }
}
export function createResultScreen(root: HTMLElement) {
  return panel(
    root,
    'inset:0;padding-top:25cqh;background:#081039bb;color:#fff38d;font:italic 900 min(5cqw,7cqh)/1.35 system-ui',
  )
}
export function createDialogueBox(root: HTMLElement) {
  return panel(
    root,
    'bottom:6%;left:6%;right:6%;padding:2cqw;border:2px solid #9cf;background:#101634df;font:600 min(2.6cqw,4cqh)/1.4 system-ui',
  )
}
