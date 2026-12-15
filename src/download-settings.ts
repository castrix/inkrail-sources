import { sourceRateLimitError } from './source-rate-limit'

export async function waitDownloadCooldown(_source: string, ms: number) {
  // Don't keep the whole runner stalled beyond its 60s RPC deadline. The
  // host can pause this source and enforce the remaining publisher cooldown.
  if (ms > 30_000) throw sourceRateLimitError(String(Math.ceil(ms / 1000)))
  await new Promise(resolve => setTimeout(resolve, ms))
}
