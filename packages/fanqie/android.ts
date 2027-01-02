import { setTimeout as delay } from 'node:timers/promises'
import { device } from './device'
import { accessRequired, androidLink, openingText, type AppChapter, type Reader } from './parsers'
import type { Context } from './network'
import { text } from './text'

const instrument = 'org.inkrail.fanqie/.Read'
const app = 'com.dragon.read'
const utf8 = (value: string) => Buffer.from(value).toString('base64url')

export function androidArgs(chapter: Reader, css: string) {
  const uri = androidLink(chapter.bookId, chapter.itemId)
  const title = text(chapter.title)
  const expected = Number(chapter.chapterWordNumber)
  const opening = openingText(chapter, css)
  if (!title || !opening || !Number.isSafeInteger(expected) || expected <= opening.length ||
      expected > 50_000 || chapter.isChapterLock !== true) throw accessRequired()
  return {
    // adb shell parses its command a second time. Only validated decimal
    // IDs enter the URI, and all free-form arguments use Base64URL.
    open: ['shell', "am start -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d '" + uri + "' -p " + app],
    read: ['exec-out', 'am', 'instrument', '-w', '-e', 'book', chapter.bookId, '-e', 'chapter', chapter.itemId,
      '-e', 'title', utf8(title), '-e', 'expected', String(expected), '-e', 'prefix', utf8(opening.slice(0, 40)), instrument]
  }
}

export function decodeResult(output: string): AppChapter {
  const encoded = output.match(/^INSTRUMENTATION_RESULT: chapter=([a-zA-Z0-9+/=]+)\r?$/m)?.[1]
  if (!encoded || !/^INSTRUMENTATION_CODE: -1\r?$/m.test(output)) throw accessRequired()
  try { return JSON.parse(Buffer.from(encoded, 'base64').toString('utf8')) }
  catch { throw accessRequired() }
}

type Result = { titleOriginal: string; paragraphs: string[]; publishedAt: string | null }
let tail = Promise.resolve()
export async function androidChapter(chapter: Reader, css: string, context: Context, started: number,
  cached: () => Promise<Result | undefined>, accept: (result: AppChapter) => Promise<Result>): Promise<Result> {
  const args = androidArgs(chapter, css)
  const limit = AbortSignal.timeout(Math.max(1, 55_000 - (Date.now() - started)))
  const signal = context.signal ? AbortSignal.any([context.signal, limit]) : limit
  const job = tail.then(async () => {
    signal.throwIfAborted()
    // Another request can have filled the cache while this one was queued.
    const saved = await cached()
    if (saved) return saved
    let current: Awaited<ReturnType<typeof device>> | undefined
    let reading = false
    let result: AppChapter
    try {
      signal.throwIfAborted()
      current = await device(context.dataDir!, signal)
      const helpers = await current.invoke(['shell', 'pm', 'list', 'instrumentation', 'org.inkrail.fanqie'])
      if (!helpers.split(/\r?\n/).some(line => line.startsWith('instrumentation:' + instrument + ' '))) throw accessRequired()
      // The tested view names and selection handles are specific to this build.
      const version = await current.invoke(['shell', 'dumpsys package com.dragon.read | grep versionName='])
      if (version.trim() !== 'versionName=7.5.1.32') throw accessRequired()
      const opened = await current.invoke(args.open)
      if (!opened.includes('Starting: Intent') || opened.includes('Error:')) throw accessRequired()
      // Wait for the deep link to replace any previous reader window.
      await delay(850, undefined, { signal })
      reading = true
      result = decodeResult(await current.invoke(args.read))
      reading = false
      signal.throwIfAborted()
    } catch {
      if (reading && signal.aborted) await current?.cancel().catch(() => {})
      context.signal?.throwIfAborted()
      throw accessRequired()
    } finally {
      current?.close()
    }
    return accept(result)
  })
  // One reader has one current page, even across distinct book requests.
  tail = job.then(() => {}, () => {})
  return job.catch(error => {
    context.signal?.throwIfAborted()
    if (limit.aborted) throw accessRequired()
    throw error
  })
}
