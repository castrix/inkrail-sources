import { browser, image, site, verificationTab, type Context } from './network'
import { bookUrl, chapterText, coverUrl, directory, language, metadata, origin, parseBook, parseLink, parseReader, readerUrl, status } from './parsers'
import { text } from './text'

// Inkrail requests book metadata and the directory concurrently. Share that
// snapshot, but start a fresh fetch on the next sync, even after an error.
const pending = new Map<string, Promise<ReturnType<typeof parseBook>>>()
function book(id: string, signal?: AbortSignal) {
  signal?.throwIfAborted()
  const prior = pending.get(id)
  if (prior) return prior
  const request = site(bookUrl(id), signal).then(html => parseBook(html, id)).finally(() => pending.delete(id))
  pending.set(id, request)
  return request
}

async function resolve({ url }: { url: string }, context?: Context) {
  const { id, reader } = parseLink(url)
  if (!reader) return { id }
  // A reader link identifies a chapter, even when the book and chapter
  // identifiers look alike. The book ID is public on preview pages too.
  const { chapter } = parseReader(await site(readerUrl(id), context?.signal), id)
  return { id: chapter.bookId }
}

type Params = { query?: string; page?: number; sort?: string; audience?: string; status?: string }
type Card = {
  book_id: string; book_name: string; author?: string; thumb_url?: string; creation_status?: number
  word_count?: string; category?: string; last_chapter_title?: string; book_abstract?: string; abstract?: string
}
type Listing = { book_list?: Card[]; search_book_data_list?: Card[]; has_more?: boolean; total_count?: number }

async function catalog({ query = '', page = 1, sort, audience, status: state }: Params, context?: Context) {
  query = query.trim()
  if (!Number.isSafeInteger(page) || page < 1) throw Error('Invalid Fanqie page.')
  if (/^https?:\/\//i.test(query) || /^\d{18,20}$/.test(query)) {
    if (page !== 1) return { results: [], hasNext: false }
    const { id } = /^\d+$/.test(query) ? { id: query } : await resolve({ url: query }, context)
    return { results: [metadata(await book(id, context?.signal))], hasNext: false }
  }
  const pageSize = query ? 10 : 18
  const url = new URL(query ? '/api/author/search/search_book/v1' : '/api/author/library/book_list/v0/', origin)
  const paging = { page_count: String(pageSize), page_index: String(page - 1) }
  url.search = new URLSearchParams(query ? {
    filter: '127,127,127,127', ...paging, query_type: '0', query_word: query
  } : {
    ...paging, gender: audience === 'male' ? '1' : audience === 'female' ? '0' : '-1', category_id: '-1',
    creation_status: state === 'ongoing' ? '1' : state === 'completed' ? '0' : '-1',
    word_count: '-1', book_type: '-1', sort: sort === 'latest' ? '1' : sort === 'word-count' ? '2' : '0'
  }).toString()
  const payload: { code: number; data?: Listing } = JSON.parse(await site(url.href, context?.signal))
  const data = payload.data
  const books = query ? data?.search_book_data_list : data?.book_list
  if (payload.code !== 0 || !data || !Array.isArray(books)) throw Error('Fanqie catalog is unavailable.')
  const label = (value: unknown) => text(value, query ? 'reader' : 'library')
  const seen = new Set<string>()
  const results = books.flatMap(item => {
    const id = item.book_id
    if (!id || !item.book_name || seen.has(id)) return []
    const sourceUrl = bookUrl(id)
    seen.add(id)
    return [{
      sourceNovelId: id, sourceUrl, indexUrl: sourceUrl, language, titleOriginal: label(item.book_name),
      author: label(item.author) || null, description: label(item.book_abstract || item.abstract) || null,
      coverUrl: coverUrl(item.thumb_url), sourceStatus: status(item.creation_status), category: label(item.category) || null,
      wordCountLabel: label(item.word_count) || null, latestChapter: label(item.last_chapter_title) || null
    }]
  })
  const hasNext = books.length > 0 && (data.has_more ?? page * pageSize < Number(data.total_count))
  return { results, hasNext }
}

async function asset({ url, referer }: { url: string; referer?: string }, context?: Context) {
  const src = coverUrl(url)
  if (!src) throw Error('Unknown Fanqie cover URL.')
  // Listing images can expire sooner than Inkrail's cover cache. Obtain a
  // fresh signed URL from the book page instead of changing any CDN parameters.
  const expires = Number(new URL(src).searchParams.get('x-expires'))
  if (referer && expires > 0 && expires * 1000 <= Date.now()) {
    const link = parseLink(referer)
    if (!link.reader) {
      const fresh = metadata(await book(link.id, context?.signal)).coverUrl
      if (fresh) return image(fresh, context?.signal)
    }
  }
  return image(src, context?.signal)
}

export default {
  search: catalog, browse: catalog, resolve, asset, browser, verificationTab,
  async metadata({ id }: { id: string }, context?: Context) {
    return metadata(await book(id, context?.signal))
  },
  async chapters({ id }: { id: string }, context?: Context) {
    return directory(await book(id, context?.signal))
  },
  async chapter({ id, bookId }: { id: string; bookId: string; url?: string }, context?: Context) {
    bookUrl(bookId)
    const { chapter, css } = parseReader(await site(readerUrl(id), context?.signal), id, bookId)
    return chapterText(chapter, css)
  }
}
