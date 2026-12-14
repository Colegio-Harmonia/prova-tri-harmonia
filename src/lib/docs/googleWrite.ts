import type { docs_v1 } from 'googleapis'
import { setTimeout as delay } from 'node:timers/promises'

let nextWriteAt = 0

export function isGoogleRateLimit(error: unknown): boolean {
  const { code, message, response } = (error ?? {}) as { code?: number | string; message?: string; response?: { status?: number } }
  const status = Number(response?.status ?? code)
  return status === 429 || /rate.?limit|quota exceeded|resource.exhausted|too many requests/i.test(message ?? '')
}

export function isTransientGoogleError(error: unknown): boolean {
  const { code, response } = (error ?? {}) as { code?: number | string; response?: { status?: number } }
  const status = Number(response?.status ?? code)
  return isGoogleRateLimit(error) || [500, 502, 503, 504].includes(status) || /^(ECONNRESET|ETIMEDOUT|EAI_AGAIN)$/.test(String(code))
}

export async function writeGoogleDoc(docs: docs_v1.Docs, params: docs_v1.Params$Resource$Documents$Batchupdate) {
  for (let attempt = 0; ; attempt++) {
    const now = Date.now()
    const scheduled = Math.max(now, nextWriteAt)
    nextWriteAt = scheduled + 1350
    if (scheduled > now) await delay(scheduled - now)
    try {
      return await docs.documents.batchUpdate(params, { timeout: 30_000 })
    } catch (error) {
      if (attempt >= 3 || !isGoogleRateLimit(error)) throw error
      const hold = (2 ** attempt * 4500) + Math.random() * 1000
      nextWriteAt = Math.max(nextWriteAt, Date.now() + hold)
    }
  }
}
