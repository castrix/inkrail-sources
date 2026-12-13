import { afterEach, expect, it, vi } from 'vitest'
import source from '../packages/novelping/index'

afterEach(() => vi.unstubAllGlobals())

it('indexes the full chapter archive, including chapters beyond the book preview', async () => {
  const prefix = 'https://novelping.com/book/example/'
  const rows = Array.from({ length: 45 }, (_, i) =>
    '<li data-chapter-item><a href="' + prefix + (i + 1) + '" title="Chapter ' + (i + 1) + '">Read</a></li>')
  const fetcher = vi.fn(async (_url: string) => new Response('<template>' + rows.join('') + '</template>'))
  vi.stubGlobal('fetch', fetcher)
  const result = await source.chapters({id:'example'})
  expect(fetcher.mock.calls[0]?.[0]).toBe('https://novelping.com/ajax/chapter-archive?novelId=example')
  expect(result.expectedCount).toBe(45)
  expect(result.chapters.at(-1)).toMatchObject({sourceChapterId:'45', position:45, titleOriginal:'Chapter 45'})
})

it('returns chapter paragraphs in order and excludes comments', async () => {
  vi.stubGlobal('fetch', async () => new Response('<a class="chr-title">Chapter 1</a><div id="chr-content"><p>First.</p><p>Second.</p></div><p>A comment.</p>'))
  expect(await source.chapter({bookId:'example',id:'one'})).toEqual({
    titleOriginal:'Chapter 1', paragraphs:['First.', 'Second.'], publishedAt:null
  })
})
