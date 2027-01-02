import { existsSync } from 'node:fs'
import { sourceFetch } from '../../src/network-fetch'
import { createSourceBrowser } from '../../src/source-browser'
import { sourceRateLimitError } from '../../src/source-rate-limit'
import { accessRequired, bookUrl, coverUrl, origin, parseLink, readerUrl } from './parsers'

export type Context = {
  signal?: AbortSignal
  dataDir?: string
  config?: { readerMode?: string }
}
type BrowserAction = { action: string; verificationUrl?: string; viewport?: { width: number; height: number } }

function verificationPage(hint?: string) {
  if (hint) {
    try {
      const { id, reader } = parseLink(hint)
      return reader ? readerUrl(id) : bookUrl(id)
    } catch { /* Only navigate to a canonical Fanqie page. */ }
  }
  return origin + '/'
}

const session = createSourceBrowser({
  name: 'fanqie', locale: 'zh-CN', allowRetarget: true, verificationPage,
  async ready(page, target) {
    const url = new URL(page.url())
    if (url.origin !== origin || await page.locator('.muye-to-vip, #captcha_container').first().isVisible()) return false
    if (target.startsWith(origin + '/reader/')) {
      return url.origin + url.pathname === target && await page.locator('.muye-reader-content p').first().isVisible()
    }
    return page.locator('#app').isVisible()
  }
})

export const verificationTab = session.verificationTab
export function browser({ action, verificationUrl, viewport }: BrowserAction) {
  if (action === 'open') return session.open(verificationUrl, viewport)
  if (action === 'close') return session.close()
  return session.status()
}

function timeout(signal?: AbortSignal) {
  const limit = AbortSignal.timeout(18_000)
  return signal ? AbortSignal.any([signal, limit]) : limit
}

export async function site(url: string, signal?: AbortSignal, readerId?: string) {
  signal?.throwIfAborted()
  if (!url.startsWith(origin + '/')) throw Error('Unexpected Fanqie host.')
  const headers: Record<string, string> = {
    'accept-language': 'zh-CN,zh;q=0.9', referer: readerId ? readerUrl(readerId) : origin + '/'
  }
  if (readerId) headers.ismobile = '0'
  let response: Response
  // Only an owner-opened profile can supply a session. Public browsing and
  // reading do not require Chromium. Cookies never follow a redirect or image.
  if (session.hasManualWindow() || existsSync(session.profileDirectory())) {
    const profile = await session.context(true)
    const result = await profile.request.get(url, { headers, maxRedirects: 0, timeout: 18_000 })
    try {
      response = new Response(await result.text(), { status: result.status(), headers: result.headers() })
    } finally { await result.dispose() }
  } else {
    response = await sourceFetch(url, { redirect: 'manual', headers, signal: timeout(signal) })
  }
  if (!response.ok || response.headers.has('bdturing-verify')) {
    await response.body?.cancel()
    if (response.status === 429) throw sourceRateLimitError(response.headers.get('retry-after'))
    if ([401, 403].includes(response.status) || response.headers.has('bdturing-verify')) throw accessRequired()
    throw Error('Fanqie returned HTTP ' + response.status)
  }
  const body = await response.text()
  signal?.throwIfAborted()
  if (!body.trim()) throw Error('Fanqie returned an empty response.')
  return body
}

export async function image(value: string, signal?: AbortSignal) {
  const url = coverUrl(value)
  if (!url) throw Error('Unknown Fanqie cover URL.')
  const response = await sourceFetch(url, {
    redirect: 'manual', signal: timeout(signal), headers: { referer: origin + '/' }
  })
  if (!response.ok || !response.body || !/^image\/(?:png|jpeg|webp|avif|gif)\b/i.test(response.headers.get('content-type') || '')) {
    await response.body?.cancel()
    if (response.status === 429) throw sourceRateLimitError(response.headers.get('retry-after'))
    throw Object.assign(Error('Fanqie cover unavailable.'), { statusCode: response.status })
  }
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const part of response.body) {
    size += part.byteLength
    if (size > 12 * 1024 * 1024) throw Error('Fanqie cover is too large.')
    chunks.push(part)
  }
  if (!size) throw Error('Empty Fanqie cover.')
  return { base64: Buffer.concat(chunks).toString('base64') }
}
