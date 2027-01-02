import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { mobileApi } from './mobile-api'
import { androidChapter } from './android'
import { site, type Context } from './network'
import { accessRequired, appChapterText, chapterText, origin, parseReader, readerUrl, type AppChapter, type Reader } from './parsers'

// Give a challenged JSON endpoint a rest. The public reader page can still
// supply the chapter's metadata or a complete, unlocked chapter.
let apiRetryAt = 0
async function apiChapter(id: string, bookId: string, signal?: AbortSignal) {
  if (Date.now() < apiRetryAt) return
  try {
    const response = await site(origin + '/api/reader/full?itemId=' + id, signal, id)
    const { code, data } = JSON.parse(response)
    const c = data?.chapterData
    if (code === 0 && c?.itemId === id && c.bookId === bookId && c.isChapterLock === false) {
      return chapterText(c, typeof data.css === 'string' ? data.css : '')
    }
  } catch (error: any) {
    signal?.throwIfAborted()
    if (error?.statusCode === 429) throw error
    if (error?.code === 'WAITING_FOR_ACCESS') apiRetryAt = Date.now() + 30 * 60_000
  }
}

type Chapter = ReturnType<typeof appChapterText>

async function cached(path: string, chapter: Reader, css: string) {
  try {
    const result = JSON.parse(await readFile(path, 'utf8')) as AppChapter
    return appChapterText(chapter, css, result)
  } catch {
    // A stale preview, interrupted write or an old edition must never count.
    return undefined
  }
}

async function save(dir: string, path: string, body: AppChapter) {
  const tmp = path + '.' + randomUUID() + '.tmp'
  try {
    await mkdir(dir, { recursive: true, mode: 0o700 })
    await writeFile(tmp, JSON.stringify(body), { flag: 'wx', mode: 0o600 })
    await rename(tmp, path)
  } finally {
    await rm(tmp, { force: true }).catch(() => {})
  }
}

export async function readChapter(id: string, bookId: string, context?: Context): Promise<Chapter> {
  const mode = context?.config?.readerMode ?? 'API first'
  const signal = context?.signal
  signal?.throwIfAborted()
  const started = Date.now()
  if (mode !== 'Web') {
    const result = await apiChapter(id, bookId, signal)
    if (result) return result
  }
  const { chapter, css } = parseReader(await site(readerUrl(id), signal), id, bookId)
  if (chapter.isChapterLock !== true || mode === 'Web') return chapterText(chapter, css)
  const dir = context?.dataDir && join(context.dataDir, 'chapters', bookId)
  const path = dir && join(dir, id + '.json')
  const lookup = async () => {
    const copy = path ? await cached(path, chapter, css) : undefined
    signal?.throwIfAborted()
    return copy
  }
  const copy = await lookup()
  if (copy) return copy
  const accept = async (result: AppChapter) => {
    const value = appChapterText(chapter, css, result)
    signal?.throwIfAborted()
    if (dir && path) await save(dir, path, result)
    return value
  }
  const result = await mobileApi(chapter, css, signal)
  if (result) return accept(result)
  if (mode !== 'API + Android' || !context?.dataDir) throw accessRequired()
  return androidChapter(chapter, css, context, started, lookup, accept)
}
