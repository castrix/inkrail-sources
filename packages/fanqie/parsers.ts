import { load } from 'cheerio/slim'
import { text } from './text'

export const origin = 'https://fanqienovel.com'
export const language = 'zh-Hans'
export const accessRequired = () => Object.assign(Error('WAITING_FOR_ACCESS'), { code: 'WAITING_FOR_ACCESS' })

// Fanqie IDs exceed Number.MAX_SAFE_INTEGER. Never round-trip them through Number.
function identifier(value: unknown) {
  if (typeof value !== 'string' || !/^[1-9]\d{0,19}$/.test(value)) throw Error('Invalid Fanqie ID.')
  return value
}

export const bookUrl = (id: string) => origin + '/page/' + identifier(id)
export const readerUrl = (id: string) => origin + '/reader/' + identifier(id)

export function parseLink(value: string) {
  const url = URL.parse(value)
  const match = url?.pathname.match(/^\/(page|reader)\/([1-9]\d{0,19})\/?$/)
  if (!url || !match || !['https:', 'http:'].includes(url.protocol) || url.username || url.password ||
      url.port || !/^(?:www\.)?fanqienovel\.com$/.test(url.hostname)) {
    throw Error('Expected a Fanqie book or reader link.')
  }
  return { id: match[2]!, reader: match[1] === 'reader' }
}

export function coverUrl(value: unknown) {
  const url = typeof value === 'string' ? URL.parse(value, origin) : null
  if (!url || !['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port ||
      !/^p\d+-(?:novel(?:-sign)?\.byteimg\.com|reading-sign\.fqnovelpic\.com|fanqiesdk-sign\.fanqiesdkpic\.com)$/.test(url.hostname) ||
      !/^\/(?:origin\/)?novel-(?:pic|static|images)\//.test(url.pathname)) return null
  url.protocol = 'https:'
  return url.href
}

function date(seconds: unknown) {
  const time = Number(seconds)
  return time > 0 && time < 1e11 ? new Date(time * 1000).toISOString() : null
}

export function status(value: unknown) {
  if (value === 0 || value === '0') return 'Completed'
  if (value === 1 || value === '1') return 'Ongoing'
  return null
}

type Entry = { itemId: string; title: string }
type Book = {
  bookId: string; bookName: string; author?: string; authorName?: string; abstract?: string
  categoryV2?: string; category?: string; thumbUrl?: string; thumbUri?: string
  wordNumber?: number; creationStatus?: number; lastPublishTime?: string; lastChapterTitle?: string
  chapterTotal: number; chapterListWithVolume: Entry[][]; itemIds?: string[]
}
export type Reader = Entry & {
  bookId: string; isChapterLock: boolean; chapterWordNumber: string; content: string; firstPassTime?: string
}

// The server sometimes serializes optional values (e.g. libra) as bare
// undefined. Read a single object, leaving strings and quoted escapes intact.
// JSON.parse still rejects expressions. Never evaluate the site's scripts.
function state(html: string) {
  const start = /window\.__INITIAL_STATE__\s*=\s*(?=\{)/.exec(html)
  if (!start) throw Error('Fanqie page data is missing.')
  let from = start.index + start[0].length
  let depth = 0
  let quoted = false
  const chunks: string[] = []
  for (let i = from; i < html.length; i++) {
    const char = html[i]
    if (quoted) {
      if (char === '\\') i++
      else if (char === '"') quoted = false
    } else if (char === '"') quoted = true
    else if (char === '{') depth++
    else if (char === '}' && --depth === 0) {
      chunks.push(html.slice(from, i + 1))
      try {
        return JSON.parse(chunks.join('')) as { page?: Book; reader?: { chapterData?: Reader }; common?: { css?: string } }
      } catch {
        throw Error('Invalid Fanqie page data.')
      }
    } else if (char === 'u' && html.startsWith('undefined', i)) {
      chunks.push(html.slice(from, i), 'null')
      i += 'undefined'.length - 1
      from = i + 1
    }
  }
  throw Error('Incomplete Fanqie page data.')
}

export function parseBook(html: string, id: string) {
  const book = state(html).page
  if (!book || book.bookId !== id || !text(book.bookName)) throw Error('Fanqie returned a different or unavailable book.')
  return book
}

export function metadata(book: Book) {
  const sourceUrl = bookUrl(book.bookId)
  let categories: { Name?: string; MainCategory?: boolean }[] = []
  try {
    const values = JSON.parse(book.categoryV2 || '[]')
    if (Array.isArray(values)) categories = values.filter(value => typeof value?.Name === 'string')
  } catch { /* Some older books have only a category label. */ }
  const tags = [...new Set(categories.map(category => text(category.Name)).filter(Boolean))]
  return {
    sourceNovelId: book.bookId, sourceUrl, indexUrl: sourceUrl, language,
    titleOriginal: text(book.bookName), author: text(book.author || book.authorName) || null,
    category: text(categories.find(category => category.MainCategory)?.Name) || tags[0] || text(book.category) || null,
    tags, description: text(book.abstract) || null, coverUrl: coverUrl(book.thumbUrl) || coverUrl(book.thumbUri),
    wordCountLabel: book.wordNumber ? book.wordNumber + '字' : null, sourceStatus: status(book.creationStatus),
    sourceUpdatedAt: date(book.lastPublishTime), latestChapter: text(book.lastChapterTitle) || null
  }
}

function kind(title: string) {
  if (/^(?:番外|外传|后记|序章|楔子)/.test(title)) return 'EXTRA'
  if (/^(?:请假条|请假通知|公告|上架感言|完本感言|更新说明)/.test(title)) return 'ANNOUNCEMENT'
  return 'MAIN'
}

export function directory(book: Book) {
  // itemIds can be newest-first. Only the per-volume lists give reading order.
  const seen = new Set<string>()
  const expectedCount = Number(book.chapterTotal)
  const entries = book.chapterListWithVolume
  if (!Array.isArray(entries) || !entries.every(Array.isArray)) throw Error('Fanqie chapter directory is missing.')
  const chapters = entries.flat().map((item, index) => {
    const sourceChapterId = identifier(item?.itemId)
    const titleOriginal = text(item.title)
    if (!titleOriginal || seen.has(sourceChapterId)) throw Error('Invalid or duplicate Fanqie chapter.')
    seen.add(sourceChapterId)
    return { sourceChapterId, sourceUrl: readerUrl(sourceChapterId), titleOriginal, position: index + 1, kind: kind(titleOriginal) }
  })
  if (!chapters.length || chapters.length !== expectedCount ||
      (book.itemIds && (book.itemIds.length !== expectedCount || new Set(book.itemIds).size !== expectedCount ||
        book.itemIds.some(id => !seen.has(id))))) throw Error('Fanqie chapter directory is incomplete.')
  return { chapters, expectedCount, complete: true }
}

export function parseReader(html: string, id: string, bookId?: string) {
  const data = state(html)
  const chapter = data.reader?.chapterData
  if (!chapter || chapter.itemId !== id || (bookId && chapter.bookId !== bookId)) {
    throw Error('Fanqie returned a different or unavailable chapter.')
  }
  identifier(chapter.bookId)
  return { chapter, css: data.common?.css || '' }
}

function readerLines(chapter: Reader, css: string) {
  if (/[\ue000-\uf8ff]/.test(chapter.content) && !css.includes('/dc027189e0ba4cd.woff2')) {
    throw Error('Unrecognized Fanqie reader font.')
  }
  const $ = load(chapter.content, {}, false)
  $('script,style,noscript').remove()
  $('br').replaceWith('\n')
  return $('p').toArray().map(p => $(p).text())
}

export function chapterText(chapter: Reader, css: string) {
  // The preview also has a title, paragraphs and the *full* chapter's word
  // count. Never persist it, including when needPay is zero.
  if (chapter.isChapterLock === true) throw accessRequired()
  if (chapter.isChapterLock !== false || !chapter.content || !text(chapter.title)) throw Error('Fanqie chapter data is missing.')
  const lines = readerLines(chapter, css)
  const size = lines.join('').length
  const expected = Number(chapter.chapterWordNumber)
  if (!size || !Number.isSafeInteger(expected) || expected < 1 || size < expected) {
    throw Error('Fanqie returned incomplete chapter text.')
  }
  const paragraphs = lines.flatMap(line => line.split(/\r?\n/).map(part => text(part))).filter(Boolean)
  if (!paragraphs.length) throw Error('Fanqie returned empty chapter text.')
  return { titleOriginal: text(chapter.title), paragraphs, publishedAt: date(chapter.firstPassTime) }
}

export function androidLink(bookId: string, chapterId: string) {
  return 'dragon1967://reading?bookId=' + identifier(bookId) + '&chapterId=' + identifier(chapterId)
}

export function openingText(chapter: Reader, css: string) {
  return readerLines(chapter, css).map(p => text(p)).join('')
}

export type AppChapter = {
  bookId: string
  chapterId: string
  title: string
  paragraphs: string[]
}

// A deep link can land on the cover, an old reading position, or a partial
// page. Compare the actual text with the independently fetched reader page.
export function appChapterText(chapter: Reader, css: string, result: AppChapter) {
  const titleOriginal = text(chapter.title)
  const expected = Number(chapter.chapterWordNumber)
  if (chapter.isChapterLock !== true || !result || result.bookId !== chapter.bookId ||
      result.chapterId !== chapter.itemId || !titleOriginal || typeof result.title !== 'string' ||
      result.title.replace(/\s/g, '') !== titleOriginal.replace(/\s/g, '') ||
      !Number.isSafeInteger(expected) || expected < 1 || !Array.isArray(result.paragraphs) ||
      !result.paragraphs.length || result.paragraphs.some(p => typeof p !== 'string' ||
        !p.trim() || /[\u0000-\u001f\ue000-\uf8ff\ufffd]/u.test(p))) throw accessRequired()
  const paragraphs = result.paragraphs.map(p => p.trim())
  const body = paragraphs.join('')
  const opening = openingText(chapter, css)
  if (body.length !== expected || !opening || opening.length >= expected || !body.startsWith(opening)) {
    throw accessRequired()
  }
  return { titleOriginal, paragraphs, publishedAt: date(chapter.firstPassTime) }
}
