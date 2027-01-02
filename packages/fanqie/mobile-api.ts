import { load } from 'cheerio/slim'
import { sourceFetch } from '../../src/network-fetch'
import { sourceRateLimitError } from '../../src/source-rate-limit'
import { appChapterText, type AppChapter, type Reader } from './parsers'

// Use only a plain-text response for a publicly identified chapter. A mobile
// guest's device credentials and session stay with the official app.
export function mobileText(payload: unknown, chapter: Reader, css: string): AppChapter | undefined {
  const reply = payload as { code?: number; data?: {
    book_id?: string; item_id?: string; content?: string; title?: string
  } } | null
  const c = reply?.data
  if (reply?.code !== 0 || typeof c?.title !== 'string' || typeof c.content !== 'string' ||
      !c.content || c.content.length > 512 * 1024 ||
      (c.book_id !== undefined && c.book_id !== chapter.bookId) ||
      (c.item_id !== undefined && c.item_id !== chapter.itemId)) return
  const paragraphs: string[] = []
  if (/<p(?:\s|>)/i.test(c.content)) {
    const $ = load(c.content, {}, false)
    $('script,style,noscript').remove()
    $('br').replaceWith('\n')
    for (const p of $('p').toArray()) paragraphs.push(...$(p).text().split(/\r?\n/))
  } else {
    paragraphs.push(...c.content.split(/\r?\n/))
  }
  const item = {
    bookId: chapter.bookId, chapterId: chapter.itemId, title: c.title,
    paragraphs: paragraphs.map(line => line.trim()).filter(Boolean)
  }
  try { appChapterText(chapter, css, item) }
  catch { return }
  return item
}

let retryAt = 0
export async function mobileApi(chapter: Reader, css: string, signal?: AbortSignal) {
  if (Date.now() < retryAt) return
  const url = new URL('https://api.fqnovel.com/reading/reader/full/v')
  url.search = new URLSearchParams({ book_id: chapter.bookId, item_id: chapter.itemId }).toString()
  const timeout = AbortSignal.timeout(5_000)
  try {
    const r = await sourceFetch(url.href, { redirect: 'manual', headers: { accept: 'application/json' },
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout })
    if (!r.ok || r.headers.has('bdturing-verify') || !r.headers.get('content-type')?.includes('application/json')) {
      await r.body?.cancel()
      if (r.status === 429) throw sourceRateLimitError(r.headers.get('retry-after'))
      retryAt = Date.now() + 30 * 60_000
      return
    }
    const body = await r.text()
    if (!body.trim()) {
      retryAt = Date.now() + 30 * 60_000
      return
    }
    return mobileText(JSON.parse(body), chapter, css)
  } catch (error: any) {
    signal?.throwIfAborted()
    if (error?.statusCode === 429) throw error
    retryAt = Date.now() + 60_000
  }
}
