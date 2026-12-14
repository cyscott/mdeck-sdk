import { MD01_LIMITS } from './limits.ts'
import type { MDeckSavePort } from './types.ts'

export type MCardStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
export function createMemoryStorage(): MCardStorage {
  const data = new Map<string, string>()
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value)
    },
    removeItem: (key) => {
      data.delete(key)
    },
  }
}
const encoder = new TextEncoder()
const maxBytes = MD01_LIMITS.maxSaveBytes
export type MCardWriteResult =
  { ok: true; bytes: number } | { ok: false; code: 'E-05'; bytes: number; maxBytes: number }
function tryStore(store: (raw: string) => void, raw: string): MCardWriteResult {
  const bytes = encoder.encode(raw).byteLength
  if (bytes > maxBytes) return { ok: false, code: 'E-05', bytes, maxBytes }
  store(raw)
  return { ok: true, bytes }
}
function checked(result: MCardWriteResult) {
  if (!result.ok)
    throw Object.assign(new RangeError(`E-05: ${result.bytes} bytes exceeds MCard capacity`), result)
}
function defaultStorage() {
  try {
    return globalThis.localStorage ?? createMemoryStorage()
  } catch {
    return createMemoryStorage()
  }
}
/** A host owns storage; cartridges only receive the scoped read/write capability. */
export function createMCardPort(gameId: string, storage: MCardStorage = defaultStorage()) {
  if (!gameId) throw new TypeError('Missing gameId')
  const key = `mdeck:save:${gameId}`
  const tryWrite = (raw: string) => tryStore((value) => storage.setItem(key, value), raw)
  return {
    read: () => storage.getItem(key),
    tryWrite,
    write: (raw: string) => checked(tryWrite(raw)),
    clear: () => storage.removeItem(key),
  }
}
export interface MCardOptions<T> {
  schema: number
  fallback: T
  migrate?: (data: unknown, from: number, to: number) => T
  validate: (value: unknown) => boolean
}
export function createTypedMCard<T>(port: MDeckSavePort, options: MCardOptions<T>) {
  const { schema, validate, migrate } = options
  if (!Number.isSafeInteger(schema) || schema < 0) throw new TypeError('Invalid save schema')
  function tryWrite(data: T) {
    if (!validate(data)) throw new TypeError('Invalid save data')
    return tryStore((value) => port.write(value), JSON.stringify({ schema, data }))
  }
  function read(): T {
    const raw = port.read()
    if (raw !== null) {
      try {
        const saved = JSON.parse(raw)
        const from = saved.schema
        if (Number.isSafeInteger(from) && from >= 0 && from <= schema && 'data' in saved) {
          const value = from === schema ? saved.data : migrate?.(saved.data, from, schema)
          if (value !== undefined && validate(value)) return value
        }
      } catch {
        /* Keep the original intact until the next explicit write. */
      }
    }
    return structuredClone(options.fallback)
  }
  return { read, tryWrite, write: (value: T) => checked(tryWrite(value)) }
}
