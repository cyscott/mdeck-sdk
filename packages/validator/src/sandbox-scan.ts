import { issue, type ValidationIssue } from './limits.ts'

const networkFix = 'Bundle this resource in the cartridge and use a relative asset path.'
const domFix = 'Use the MD-01 host APIs; remove dynamic code and parent-page access.'
const blank = (s: string) => s.replace(/[^\r\n]/g, ' ')

// Retain offsets while hiding comments and literal text. Keep template expressions live.
function maskJs(src: string) {
  const out: string[] = []
  const templates: number[] = []
  let start = 0, depth = 0
  for (let i = 0; i < src.length;) {
    const c = src[i], next = src[i + 1]
    const resume = c === '}' && templates.at(-1) === depth
    if (c === '{') depth++
    if (c === '}') depth--
    if (c !== '"' && c !== "'" && c !== '`' && !resume && !(c === '/' && (next === '/' || next === '*'))) { i++; continue }
    out.push(src.slice(start, i))
    const pos = i++
    if (c === '/') {
      const end = src.indexOf(next === '/' ? '\n' : '*/', i + 1)
      i = end === -1 ? src.length : end + (next === '/' ? 0 : 2)
    } else {
      if (resume) templates.pop()
      const quote = resume ? '`' : c
      while (i < src.length) {
        const ch = src[i++]
        if (ch === '\\') i++
        else if (ch === quote) break
        else if (quote === '`' && ch === '$' && src[i] === '{') { templates.push(++depth); i++; break }
      }
    }
    // Preserve the opening quote so a URL argument can be located after
    // intervening whitespace or comments, without exposing literal bodies.
    out.push(c === '/' || resume ? blank(src.slice(pos, i)) : c + blank(src.slice(pos + 1, i)))
    start = i
  }
  return out.join('') + src.slice(start)
}

export function scanSandbox(path: string, source: string): ValidationIssue[] {
  const findings: ValidationIssue[] = []
  const lines = [0]
  for (const m of source.matchAll(/\r\n?|\n/g)) lines.push(m.index + m[0].length)
  function report(index: number, pattern: string, network = false, storage = false) {
    let lo = 0, hi = lines.length
    while (lo + 1 < hi) {
      const mid = (lo + hi) >>> 1
      if (lines[mid] <= index) lo = mid
      else hi = mid
    }
    const fix = storage ? 'Use MCard instead of direct localStorage outside host preview.' : network ? networkFix : domFix
    findings.push({ ...issue(network ? 'E-07' : 'E-08', `Sandbox: ${pattern.trim()}`, fix, path),
      severity: storage ? 'warning' : 'error', line: lo + 1, pattern: pattern.trim() })
  }
  function js(src: string, offset: number) {
    const code = maskJs(src)
    for (const m of code.matchAll(/\b(?:new\s+)?(?:WebSocket|EventSource|(?:webkit|moz)?RTCPeerConnection)\s*\(|\bXMLHttpRequest\b|\bnavigator\s*\.\s*sendBeacon\s*\(/g)) report(offset + m.index, m[0], true)
    for (const m of code.matchAll(/\b(?:eval|(?:new\s+)?Function)\s*\(|\bdocument\s*\.\s*cookie\b|\bwindow\s*\.\s*(?:top\b|parent\s*\.\s*location\b)|\blocalStorage\b/g)) {
      report(offset + m.index, m[0], false, m[0] === 'localStorage')
    }
    for (const m of code.matchAll(/\b(?:(?:fetch|import|require)\s*\(|import\b|from\b)\s*["'`]/gi)) {
      const start = m.index + m[0].length
      const external = /^\s*(?:(?:https?|wss?):|\/\/)/i.exec(src.slice(start))
      if (external) report(offset + m.index, src.slice(m.index, start + external[0].length), true)
    }
  }
  function css(src: string, offset: number) {
    const clean = src.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, blank)
    for (const m of clean.matchAll(/(?:@import\s+(?:url\s*\(\s*)?|\burl\s*\(\s*)["']?\s*(?:https?:|\/\/)/gi)) report(offset + m.index, m[0], true)
  }
  if (/\.(?:html?|svg)$/i.test(path)) {
    const clean = source.replace(/<!--[\s\S]*?(?:-->|$)/g, blank)
    const html = clean.replace(/(<(script|style)\b[^>]*>)([\s\S]*?)(<\/\2\s*>|$)/gi,
      (_, open: string, kind: string, body: string, close: string, offset: number) => {
        if (kind.toLowerCase() === 'style') css(body, offset + open.length)
        else js(body, offset + open.length)
        return open + blank(body) + close
      })
    for (const tag of html.matchAll(/<[a-z][^>]*>/gi)) {
      for (const m of tag[0].matchAll(/\b(?:src|href|action|poster)\s*=\s*["']?\s*(?:https?:|\/\/)/gi)) report(tag.index + m.index, m[0], true)
      for (const m of tag[0].matchAll(/\b(on\w+|style)\s*=\s*(["'])(.*?)\2/gis)) {
        const start = tag.index + m.index + m[0].indexOf(m[2]) + 1
        if (m[1].toLowerCase() === 'style') css(m[3], start)
        else js(m[3], start)
      }
    }
  } else if (/\.css$/i.test(path)) css(source, 0)
  else if (/\.(?:[cm]?[jt]sx?)$/i.test(path)) js(source, 0)
  return findings
}
