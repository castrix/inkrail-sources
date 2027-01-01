import { sourceFetch } from '../../src/network-fetch'
import { sourceRateLimitError } from '../../src/source-rate-limit'

import { origin, imageOrigin, imageUrl } from './links'
import { browserContext, nativeSession } from './session'

export async function request(href: string, signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(18_000)
  let url = new URL(href)
  const expected = url.origin
  if (expected !== origin && expected !== imageOrigin) throw Error('Unexpected WTR-LAB host.')
  for (let i = 0; i < 4; i++) {
    // Covers are routed through WTR-LAB's image endpoint before it returns
    // the resized file on the original CDN. No other host changes are allowed.
    const relay = expected === imageOrigin && url.origin === origin && url.pathname === '/api/v2/img'
    if ((!relay && url.origin !== expected) || url.username || url.password) throw Error('Unexpected WTR-LAB redirect.')
    const response = await sourceFetch(url.href, {
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout, redirect:'manual',
      headers: { 'accept-language':'en', referer:origin + '/en/' }
    })
    if (response.status === 429) throw sourceRateLimitError(response.headers.get('retry-after'))
    const next = response.headers.get('location')
    if (next && [301,302,303,307,308].includes(response.status)) {
      await response.body?.cancel()
      url = new URL(next, url)
      continue
    }
    if (response.status === 403 && expected === origin) {
      // A completed verification lives in the user's source-only profile.
      // Keep navigation on the same origin when using that profile's cookies.
      await response.body?.cancel()
      if (nativeSession) {
        const page=await nativeSession.read(url.href,false,signal)
        if(!page.html)throw Error('WAITING_FOR_ACCESS')
        return new Response(page.html)
      }
      const profile = await browserContext(true)
      const saved = await profile.request.get(url.href, { maxRedirects:0, timeout:15_000 })
      try {
        const location = saved.headers().location
        if (location && [301,302,303,307,308].includes(saved.status())) {
          url = new URL(location,url)
          continue
        }
        if (saved.status() === 429) throw sourceRateLimitError(saved.headers()['retry-after'] || null)
        if (!saved.ok()) throw Error('WAITING_FOR_ACCESS')
        return new Response(new Uint8Array(await saved.body()))
      } finally { await saved.dispose() }
    }
    if (!response.ok) throw Object.assign(Error('WTR-LAB returned HTTP ' + response.status),{ statusCode:response.status })
    return response
  }
  throw Error('Too many WTR-LAB redirects.')
}

export async function asset({url}: {url:string}, context?: {signal?:AbortSignal}) {
  const src = imageUrl(url)
  if (!src) throw Error('Unknown WTR-LAB cover URL.')
  const response = await request(src, context?.signal)
  if (!/^image\/(?:jpeg|png|webp|avif|gif)\b/i.test(response.headers.get('content-type') || '') || !response.body) {
    throw Error('WTR-LAB cover unavailable.')
  }
  const parts: Buffer[] = []
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.byteLength
    if (size > 12 * 1024 * 1024) throw Error('WTR-LAB cover is too large.')
    parts.push(Buffer.from(chunk))
  }
  return { base64: Buffer.concat(parts).toString('base64') }
}
