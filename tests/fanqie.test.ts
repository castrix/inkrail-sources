import { afterEach, describe, expect, it, vi } from 'vitest'
import source from '../packages/fanqie/index'
import { chapterText, coverUrl, directory, parseBook, parseLink } from '../packages/fanqie/parsers'
import { text } from '../packages/fanqie/text'
import { sourceFetch } from '../src/network-fetch'

vi.mock('../src/network-fetch', () => ({ sourceFetch: vi.fn() }))
vi.mock('../src/source-browser', () => ({
  createSourceBrowser: () => ({
    hasManualWindow: () => false,
    profileDirectory: () => 'work/nonexistent-fanqie-test-profile',
    verificationTab: () => undefined
  })
}))
const fetcher = vi.mocked(sourceFetch)
afterEach(() => fetcher.mockReset())

const origin = 'https://fanqienovel.com'
const id = '7600000000000000001'
const one = '7600000000000000002'
const two = '7600000000000000003'
const url = origin + '/page/' + id
const reader = origin + '/reader/' + two
const font = 'src:url(https://lf6-awef.bytetos.com/obj/awesome-font/c/dc027189e0ba4cd.woff2)'
const picture = 'https://p3-novel-sign.byteimg.com/novel-pic/example.image?x-signature=a%2Bb'
const chapter = {
  bookId: id, itemId: two, title: '第2章 春山', isChapterLock: false, firstPassTime: '1700000000',
  content: '<p>春风&amp;雨</p><p>花开</p>', chapterWordNumber: '6'
}
const first = { itemId: one, title: '第1章 新的公告' }
const last = { itemId: two, title: '番外 归来' }
const book = {
  bookId: id, bookName: '测试小说', author: '示例', creationStatus: 1, abstract: '简介', wordNumber: 1000,
  lastPublishTime: '1700000000', thumbUrl: picture, chapterTotal: 2,
  categoryV2: JSON.stringify([{ Name: '系统' }, { Name: '玄幻', MainCategory: true }]),
  chapterListWithVolume: [[first], [last]], itemIds: [two, one]
}
const state = (data: unknown) => '<script>window.__INITIAL_STATE__=' + JSON.stringify(data) + ';\n</script>'
const chapterPage = (changes: object = {}) => state({ common: { css: font }, reader: {
  chapterData: { ...chapter, ...changes }, nextChapterData: { ...chapter, itemId: one }
} })
const respond = (html: string) => fetcher.mockResolvedValueOnce(new Response(html))

describe('Fanqie links and book data', () => {
  it('preserves 64-bit IDs and resolves a preview without fetching the pasted host or query string', async () => {
    expect(await source.resolve({ url: 'http://www.fanqienovel.com/page/' + id + '/?from=app#abc' })).toEqual({ id })
    expect(fetcher).not.toHaveBeenCalled()
    respond(chapterPage({ isChapterLock: true, needPay: 0 }))
    expect(await source.resolve({ url: reader + '?from=share' })).toEqual({ id })
    expect(fetcher.mock.calls[0]![0]).toBe(reader)
  })

  it.each(['https://fanqienovel.com.evil.invalid/page/123', 'http://user@fanqienovel.com/page/1',
    origin + ':99/reader/1', origin + '/page/1/2', origin + '/page/1%2f2', origin + '/search/test',
    origin + '/reader/0', 'file:///page/123', 'bad'])('rejects unrelated links %s', value => {
    expect(() => parseLink(value)).toThrow()
  })

  it('shares the current book request, checks the ID and keeps the volume order instead of the reversed ID list', async () => {
    respond(state({ page: book }))
    const [meta, result] = await Promise.all([source.metadata({ id }), source.chapters({ id })])
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(meta).toMatchObject({ sourceNovelId: id, sourceUrl: url, titleOriginal: book.bookName, author: book.author,
      coverUrl: picture, description: '简介', category: '玄幻', tags: ['系统','玄幻'], language: 'zh-Hans',
      sourceStatus: 'Ongoing', wordCountLabel: '1000字', sourceUpdatedAt: '2023-11-14T22:13:20.000Z' })
    expect(result).toMatchObject({ expectedCount: 2, complete: true, chapters: [
      { sourceChapterId: one, kind: 'MAIN', position: 1 }, { sourceChapterId: two, kind: 'EXTRA', position: 2, sourceUrl: reader }
    ] })
    respond(state({ page: { ...book, bookName: '修订' } }))
    expect((await source.metadata({ id })).titleOriginal).toBe('修订')
    expect(() => parseBook(state({ page: book }), two)).toThrow(/different/)
  })

  it('refuses missing, duplicated and inconsistent directories', () => {
    for (const changes of [{ chapterTotal: 3 }, { chapterListWithVolume: [] }, { itemIds: [one, one] },
      { itemIds: [one, id] }, { chapterListWithVolume: [[first, first]] }]) {
      expect(() => directory({ ...book, ...changes })).toThrow()
    }
  })
})

describe('Fanqie chapters', () => {
  it('reads profile responses with bare undefined fields without changing quoted prose or escapes', async () => {
    const line = String.raw`literal undefined, "libra":undefined, }; and \path`
    const payload = JSON.stringify({ reader: { chapterData: { ...chapter, content: '<p>' + line + '</p>' } } })
    const html = '<script>window.__INITIAL_STATE__ = {\n"common":{"libra":undefined,"flags":[undefined,1]},' +
      payload.slice(1) + '; window.after = {"ignored":true};</script>'
    respond(html)
    expect((await source.chapter({ id: two, bookId: id }, { config: { readerMode: 'Web' } })).paragraphs).toEqual([line])
    const bookPage = state({ page: book }).replace('{"page":', '{"common":{"libra":undefined},"page":')
    expect(parseBook(bookPage, id).bookName).toBe(book.bookName)
  })

  it('keeps locked profile responses paused and rejects unknown locks and executable expressions', async () => {
    const withLibra = (lock: string) => chapterPage({}).replace('"isChapterLock":false', '"libra":undefined,"isChapterLock":' + lock)
    respond(withLibra('true'))
    await expect(source.chapter({ id: two, bookId: id }, { config: { readerMode: 'Web' } })).rejects.toMatchObject({ code: 'WAITING_FOR_ACCESS' })
    respond(withLibra('undefined'))
    await expect(source.chapter({ id: two, bookId: id }, { config: { readerMode: 'Web' } })).rejects.toThrow(/missing/)
    respond(withLibra('(() => false)()'))
    await expect(source.chapter({ id: two, bookId: id }, { config: { readerMode: 'Web' } })).rejects.toThrow(/Invalid Fanqie page data/)
    respond('<script>window.__INITIAL_STATE__={"reader":{"libra":undefined')
    await expect(source.chapter({ id: two, bookId: id }, { config: { readerMode: 'Web' } })).rejects.toThrow(/Incomplete Fanqie page data/)
  })

  it('converts the reader and library fonts separately and rejects unassigned characters', () => {
    expect(text('\ue3e8\ue3e9')).toBe('D在')
    expect(text('\ue3e8\ue3e9', 'library')).toBe('体y')
    expect(() => text('\ue3f6')).toThrow(/character/)
    expect(() => text('\ue000', 'library')).toThrow(/character/)
    expect(() => chapterText({ ...chapter, content: '<p>春风\ue3e9山间。</p>' }, 'other.woff2')).toThrow(/font/)
  })

  it('reads the requested chapter only and preserves paragraph breaks, entities and the publication time', async () => {
    respond(chapterPage({ content: '<p>春风&amp;雨</p><p>花<br>\ue3e9</p>' }) + '<p>unrelated comment</p>')
    expect(await source.chapter({ id: two, bookId: id, url: 'https://example.invalid' }, { config: { readerMode: 'Web' } })).toEqual({
      titleOriginal: chapter.title, paragraphs: ['春风&雨', '花', '在'], publishedAt: '2023-11-14T22:13:20.000Z'
    })
    expect(fetcher.mock.calls[0]![0]).toBe(reader)
  })

  it('never saves an SVIP excerpt even if needPay is zero or the preview looks complete', async () => {
    respond(chapterPage({ isChapterLock: true, needPay: 0 }))
    await expect(source.chapter({ id: two, bookId: id }, { config: { readerMode: 'Web' } })).rejects.toMatchObject({ code: 'WAITING_FOR_ACCESS' })
    expect(() => chapterText({ ...chapter, chapterWordNumber: '1000' }, font)).toThrow(/incomplete/)
  })

  it('rejects a mismatched chapter or book, a missing lock state, and blank content', async () => {
    for (const changes of [{ itemId: one }, { bookId: two }, { isChapterLock: undefined }, { content: '' }]) {
      respond(chapterPage(changes))
      await expect(source.chapter({ id: two, bookId: id }, { config: { readerMode: 'Web' } })).rejects.toThrow()
    }
  })
})

describe('Fanqie catalog and covers', () => {
  const card = { book_id: id, book_name: '春\ue3e8', author: '示例', creation_status: 0, thumb_url: picture }
  it('uses zero-based upstream pages, advertised filters and the library font', async () => {
    respond(JSON.stringify({ code: 0, data: { book_list: [card, card], has_more: true } }))
    const result = await source.browse({ page: 3, sort: 'latest', audience: 'female', status: 'completed' })
    expect(result.results).toHaveLength(1)
    expect(result.results[0]).toMatchObject({ sourceNovelId: id, titleOriginal: '春体', sourceStatus: 'Completed', coverUrl: picture })
    expect(result.hasNext).toBe(true)
    const request = new URL(String(fetcher.mock.calls[0]![0]))
    expect(Object.fromEntries(request.searchParams)).toMatchObject({
      sort: '1', gender: '0', creation_status: '0', page_count: '18', page_index: '2'
    })
  })

  it('uses Fanqie search results, handles empty pages and escapes query parameters', async () => {
    respond(JSON.stringify({ code: 0, data: { search_book_data_list: [card], total_count: 12 } }))
    const query = '中文 &? #'
    const result = await source.search({ query, page: 2 })
    expect(result.results[0]?.titleOriginal).toBe('春D')
    expect(result.hasNext).toBe(false)
    const request = new URL(String(fetcher.mock.calls[0]![0]))
    expect(request.searchParams.get('query_word')).toBe(query)
    expect(request.searchParams.get('page_index')).toBe('1')
    respond(JSON.stringify({ code: 0, data: { search_book_data_list: [], total_count: 0 } }))
    expect(await source.search({ query })).toEqual({ results: [], hasNext: false })
  })

  it('resolves a pasted reader URL as a single result without using keyword search', async () => {
    respond(chapterPage({ isChapterLock: true }))
    respond(state({ page: book }))
    const result = await source.search({ query: reader, page: 1 })
    expect(result).toMatchObject({ hasNext: false, results: [{ sourceNovelId: id, sourceUrl: url }] })
    expect(fetcher.mock.calls.map(([u]) => u)).toEqual([reader, url])
  })

  it('distinguishes verification or throttling from a valid empty catalog', async () => {
    fetcher.mockResolvedValueOnce(new Response('', { headers: { 'bdturing-verify': '1' } }))
    await expect(source.search({ query: 'example' })).rejects.toMatchObject({ code: 'WAITING_FOR_ACCESS' })
    fetcher.mockResolvedValueOnce(new Response('', { status: 429, headers: { 'Retry-After': '15' } }))
    await expect(source.browse({})).rejects.toMatchObject({ statusCode: 429, data: { retryAfterMs: 15000 } })
    respond('{}')
    await expect(source.browse({})).rejects.toThrow(/catalog/)
  })

  it('only fetches known HTTPS covers, without following redirects or accepting HTML', async () => {
    const http = picture.replace('https:', 'http:')
    expect(coverUrl(http)).toBe(picture)
    for (const url of [picture.replace('.com/', '.com.example.org/'), 'https://localhost/novel-pic/1',
      picture.replace('p3-', 'user@p3-'), picture.replace('/novel-pic/', '/admin/')]) {
      await expect(source.asset({ url })).rejects.toThrow(/cover URL/)
    }
    expect(fetcher).not.toHaveBeenCalled()
    respond('<html>Unavailable</html>')
    await expect(source.asset({ url: http })).rejects.toThrow(/unavailable/)
    expect(fetcher).toHaveBeenCalledWith(picture, expect.objectContaining({ redirect: 'manual' }))
  })

  it('renews an expired listing image through the original book and honors cancellation', async () => {
    respond(state({ page: book }))
    fetcher.mockResolvedValueOnce(new Response('cover', { headers: { 'content-type': 'image/jpeg' } }))
    expect(await source.asset({ url: picture + '&x-expires=1', referer: url })).toEqual({ base64: 'Y292ZXI=' })
    expect(fetcher.mock.calls.map(([u]) => u)).toEqual([url, picture])
    await expect(source.metadata({ id }, { signal: AbortSignal.abort() })).rejects.toThrow()
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
})

describe('Fanqie chapter HTTP path', () => {
  it('accepts a complete chapter JSON response with matching book and item IDs in one request', async () => {
    respond(JSON.stringify({ code: 0, data: { chapterData: chapter } }))
    expect((await source.chapter({ id: two, bookId: id })).paragraphs).toEqual(['春风&雨', '花开'])
    expect(fetcher).toHaveBeenCalledOnce()
    expect(fetcher.mock.calls[0]![0]).toBe(origin + '/api/reader/full?itemId=' + two)
  })

  it('rejects locked, missing and wrong-ID API data and reads the matching web page', async () => {
    for (const changes of [{ itemId: one }, { bookId: one }, { isChapterLock: true }, { title: '' }]) {
      respond(JSON.stringify({ code: 0, data: { chapterData: { ...chapter, ...changes, content: '<p>不会存储的内容</p>' } } }))
      respond(chapterPage())
      expect((await source.chapter({ id: two, bookId: id })).paragraphs).toEqual(['春风&雨', '花开'])
    }
  })

  it('respects HTTP 429 responses without issuing additional requests', async () => {
    fetcher.mockResolvedValueOnce(new Response('', { status: 429, headers: { 'Retry-After': '12' } }))
    await expect(source.chapter({ id: two, bookId: id })).rejects.toMatchObject({ statusCode: 429 })
    expect(fetcher).toHaveBeenCalledOnce()
  })

  it('backs off the JSON path on verification and keeps public pages usable', async () => {
    fetcher.mockResolvedValueOnce(new Response('', { headers: { 'bdturing-verify': '1' } }))
    respond(chapterPage())
    respond(chapterPage())
    for (let n = 0; n < 2; n++) expect((await source.chapter({ id: two, bookId: id })).paragraphs).toHaveLength(2)
    expect(fetcher.mock.calls.map(args => args[0])).toEqual([origin + '/api/reader/full?itemId=' + two, reader, reader])
  })
})
