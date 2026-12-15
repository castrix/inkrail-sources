import { load } from 'cheerio'
import { load as loadDirectory } from 'cheerio/slim'
import { sourceRateLimitError } from '../../src/source-rate-limit'
import manifest from './manifest.json'

const origin = 'https://novelping.com'
function book(id: string) {
  if (!/^[\w-]+$/.test(id)) throw Error('Invalid NovelPing book')
  return origin + '/book/' + id
}
const images = 'https://images.novelping.com'

function coverUrl(src?: string) {
  if (!src) return null
  const url = new URL(src, origin)
  if (url.origin !== images || url.username || url.password) return null
  // The feed's 200×89 banners crop the portrait art. Reuse the book page's
  // canonical cover path, preserving its version parameter.
  url.pathname = url.pathname.replace(/^\/novel_200_89\//, '/novel/')
  return url.href
}

// The reader and the download worker can ask for the same chapter together.
// Share only in-flight work. Never cache a failed or changed chapter.
const pendingHtml = new Map<string, Promise<string>>()
function text(url: string) {
  const prior = pendingHtml.get(url)
  if (prior) return prior
  const request = fetch(url, { signal: AbortSignal.timeout(25000) }).then(response => {
    if (response.status === 429) throw sourceRateLimitError(response.headers.get('retry-after'))
    if (!response.ok) throw Error('NovelPing returned ' + response.status)
    return response.text()
  }).finally(() => pendingHtml.delete(url))
  pendingHtml.set(url, request)
  return request
}
async function html(url: string) { return load(await text(url)) }
const sorts = new Map([
  ['last-updated', 'LASTEST'], ['recently-added', 'NEW'], ['most-viewed', 'ALL_TIME'],
  ['popular-this-week', 'POPULAR'], ['top-rated', 'RATING'], ['most-chapters', 'CHAPTERS']
])
const languages = new Map([['English','EN'], ['Chinese','CN'], ['Japanese','JP'], ['Korean','KR']])
const genres = manifest.filters.find(field => field.key === 'genre')!.options!
const clean = (value: unknown) => typeof value === 'string' ? value.trim() : ''

type CatalogParams = {
  query?: string; page?: number; sort?: string; status?: string; genre?: string; excludeGenre?: string
  language?: string; author?: string; tag?: string; minChapters?: string
}

export function catalogUrl({ query, page = 1, sort = 'last-updated', status, genre, excludeGenre, language, author, tag, minChapters }: CatalogParams) {
  const params = new URLSearchParams()
  if (clean(query)) params.set('keyword', clean(query))
  if (genre && genre !== 'all' && genres.includes(genre)) params.set('genres', genre.toUpperCase())
  if (excludeGenre && excludeGenre !== 'all' && genres.includes(excludeGenre)) {
    if (genre === excludeGenre) throw Error('Choose different genres to include and exclude.')
    params.set('genres_exclude', excludeGenre.toUpperCase())
  }
  if (language && languages.has(language)) params.set('language', languages.get(language)!)
  if (clean(author)) params.set('author', clean(author))
  if (clean(tag)) params.set('tags', clean(tag).toUpperCase())
  if (minChapters && /^\d{1,6}$/.test(minChapters)) params.set('min_chapters', minChapters)
  // The advanced search page without a term or facets contains only a form.
  // The updates feed supports the same ordering and publication states.
  const search = params.size > 0
  const progress = status === 'ongoing' || status === 'completed' ? status : ''
  const url = new URL(search ? '/search' : '/sort/updates' + (progress ? '/' + progress : ''), origin)
  if (search && progress) params.set('status', progress)
  if (search && !params.has('keyword')) params.set('advanced', '1')
  if (search || sort !== 'last-updated') params.set('sort', sorts.get(sort) || 'LASTEST')
  params.set('page', String(page))
  url.search = params.toString()
  return url.href
}

async function catalog(params: CatalogParams) {
  const $ = await html(catalogUrl(params))
  const seen = new Set<string>()
  const results = $('.novel-title a[href]').toArray().flatMap(a => {
    const link = new URL($(a).attr('href')!, origin)
    const id = link.pathname.match(/^\/book\/([\w-]+)\/?$/)?.[1]
    const titleOriginal = $(a).text().trim()
    if (link.origin !== origin || !id || !titleOriginal || seen.has(id)) return []
    seen.add(id)
    const row = $(a).closest('.row')
    const src = row.find('img').first().attr('data-src') || row.find('img').first().attr('src')
    const completed = row.find('.label-full').length || params.status === 'completed'
    return [{
      sourceNovelId: id, sourceUrl: book(id), indexUrl: book(id), titleOriginal, language: 'en',
      author: row.find('.author').first().text().trim() || null,
      coverUrl: coverUrl(src),
      category: params.genre && params.genre !== 'all' ? params.genre : null,
      sourceStatus: completed ? 'Completed' : params.status === 'ongoing' ? 'Ongoing' : null,
      latestChapter: row.find('.chapter-title').first().text().trim().match(/^Chapter\s+(\d+)\b/i)?.[1] || null
    }]
  })
  const hasNext = $('.pagination a[href]').toArray().some(a => Number(new URL($(a).attr('href')!, origin).searchParams.get('page')) > (params.page || 1))
  return { results, hasNext }
}
export default {
  search: catalog, browse: catalog,
  resolve({url}) {
    const target = new URL(url)
    const match = target.pathname.match(/^\/book\/([\w-]+)\/?$/)
    if (target.origin !== origin || !match) throw Error('Expected a NovelPing book URL')
    return {id:match[1]}
  },
  async metadata({id}) {
    const sourceUrl = book(id), $ = await html(sourceUrl)
    const meta = (name: string) => $('meta[property="' + name + '"]').attr('content') || null
    return { sourceNovelId: id, sourceUrl, indexUrl: sourceUrl, titleOriginal: meta('og:novel:novel_name'),
      author: meta('og:novel:author'), coverUrl: meta('og:image'), description: $('#novel-description-content').text().trim(),
      sourceStatus: meta('og:novel:status'), category: meta('og:novel:genre'), language: 'en' }
  },
  async chapters({id}) {
    const prefix = book(id) + '/'
    // The archive is a simple list fragment and can contain thousands of links.
    const $ = loadDirectory(await text(origin + '/ajax/chapter-archive?novelId=' + encodeURIComponent(id)))
    const chapters = $('[data-chapter-item] a[title]').toArray().map((a, index) => {
      const sourceUrl = new URL(a.attribs.href, origin).href
      if (!sourceUrl.startsWith(prefix)) throw Error('Unexpected chapter URL')
      return { sourceChapterId: sourceUrl.slice(prefix.length), sourceUrl, position: index + 1,
        titleOriginal: a.attribs.title, kind: 'MAIN' }
    })
    if (!chapters.length) throw Error('Chapter directory unavailable')
    return { chapters, complete: true, expectedCount: chapters.length }
  },
  async chapter({bookId, id}) {
    const $ = await html(book(bookId) + '/' + encodeURIComponent(id))
    const paragraphs = $('#chr-content p').toArray().map(p => $(p).text().trim()).filter(Boolean)
    if (!paragraphs.length) throw Error('Chapter text unavailable')
    return {titleOriginal: $('.chr-title').first().text().trim(), paragraphs, publishedAt: null}
  },
  async asset({url}) {
    const src = coverUrl(url)
    if (!src) throw Error('Unknown image host')
    const options = {signal:AbortSignal.timeout(16_000)}
    let response = await fetch(src,options)
    if (response.status === 404 && src.startsWith(images + '/novel/')) {
      await response.body?.cancel()
      response = await fetch(src.replace('/novel/','/novel_200_89/'), options)
    }
    if (response.status === 429) throw sourceRateLimitError(response.headers.get('retry-after'))
    if (!response.ok || !response.headers.get('content-type')?.startsWith('image/')) throw Error('Cover unavailable')
    return {base64: Buffer.from(await response.arrayBuffer()).toString('base64')}
  }
}
