import { afterEach, expect, it, vi } from 'vitest'
import { catalogUrl } from '../packages/novelping'
import novelping from '../packages/novelping'
import { catalog, rankingUrl } from '../packages/twkan/catalog'
import { fetchHtml } from '../src/transport'
import { fetchTwkanMetadata } from '../src/sources'

it('reuses a direct TWKAN search landing until a manual refresh',async () => {
  const html = '<div class="bookbox"><div class="booknav2"><h1>Atlas</h1><p>作者：Lin</p><p>分類：玄幻奇幻</p><p>202.39萬字 | 連載</p></div></div>'
  vi.mocked(fetchHtml).mockResolvedValue({html,finalUrl:'https://twkan.com/book/333.html',transport:'impit'})
  const list = await catalog({query:'Atlas'})
  expect(list.results[0].titleOriginal).toBe('Atlas')
  expect((await fetchTwkanMetadata('333')).titleOriginal).toBe('Atlas')
  expect(fetchHtml).toHaveBeenCalledOnce()
  await fetchTwkanMetadata('333',undefined,true)
  expect(fetchHtml).toHaveBeenCalledTimes(2)
})

vi.mock('../src/transport', () => ({fetchHtml:vi.fn()}))
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks() })

it('opens TWKAN rankings and maps category and publication codes without a keyword',async () => {
  expect(rankingUrl('weekly-popularity','all','all',1)).toBe('https://twkan.com/novels/weekvisit_0_2_1.html')
  expect(rankingUrl('monthly-votes','武俠仙俠','completed',3)).toBe('https://twkan.com/novels/ticket_2_1_3.html')
  expect(rankingUrl('new-books','科幻小說','ongoing',2)).toContain('newhot_5_0_2.html')
  const html = '<li><h3><a href="/book/11.html">Atlas</a></h3><div class="labelbox"><label>Lin</label><label>全本</label></div><img data-src="/a.jpg"></li>' +
    '<div class="pagelink"><a href="/novels/allvote_3_1_3.html">Next</a></div>'
  vi.mocked(fetchHtml).mockResolvedValue({html,transport:'impit',finalUrl:'https://twkan.com/novels/allvote_3_1_2.html'})
  const page = await catalog({page:2,sort:'recommendations',category:'現代都市',status:'completed'})
  expect(fetchHtml).toHaveBeenCalledWith('https://twkan.com/novels/allvote_3_1_2.html')
  expect(page.hasNext).toBe(true)
  expect(page.results).toMatchObject([{sourceNovelId:'11',author:'Lin',sourceStatus:'全本',category:'現代都市',coverUrl:'https://twkan.com/a.jpg'}])
  expect((await catalog({page:3})).hasNext).toBe(false)
})

it('keeps the next TWKAN search page accessible after a filter removes every row',async () => {
  const html = '<li><h3><a href="/book/6.html">Rail</a></h3><div class="labelbox"><label>Lin</label><label>科幻小說</label><label>連載</label></div></li>' +
    '<div class="pagelink"><a href="/search/Rail/2.html">2</a></div>'
  vi.mocked(fetchHtml).mockResolvedValue({html,transport:'impit',finalUrl:'https://twkan.com/search/Rail/1.html'})
  expect(await catalog({query:'Rail',status:'completed'})).toEqual({results:[],hasNext:true})
  expect((await catalog({query:'Rail',category:'科幻小說',status:'ongoing'})).results).toHaveLength(1)
})

it('uses the NovelPing feed for a blank query and composes native advanced filters', () => {
  expect(catalogUrl({})).toBe('https://novelping.com/sort/updates?page=1')
  expect(catalogUrl({status:'completed',sort:'recently-added',page:2})).toBe('https://novelping.com/sort/updates/completed?sort=NEW&page=2')
  const url = new URL(catalogUrl({query:'Sea & Sun',genre:'Martial Arts',excludeGenre:'Horror',author:'K. Song',
    language:'Korean',tag:'Strategy',sort:'most-viewed',page:2,status:'ongoing',minChapters:'100'}))
  expect(url.pathname).toBe('/search')
  expect(Object.fromEntries(url.searchParams)).toEqual({keyword:'Sea & Sun',genres:'MARTIAL ARTS',genres_exclude:'HORROR',
    author:'K. Song',language:'KR',tags:'STRATEGY',sort:'ALL_TIME',page:'2',status:'ongoing',min_chapters:'100'})
  expect(() => catalogUrl({genre:'Game',excludeGenre:'Game'})).toThrow(/different genres/)
})

it('returns author, chapter and progress metadata from the listing without fetching each title',async () => {
  const html = '<div class="row"><img src="https://images.novelping.com/novel_200_89/atlas.jpg?v=7"><div class="novel-title"><a href="/book/atlas">Atlas</a></div>' +
    '<span class="author">K. Song</span><span class="label-full"></span><span class="chapter-title">Chapter 76 Spring</span></div>' +
    '<div class="novel-title"><a href="https://unrelated.invalid/book/other">Other</a></div><div class="pagination"><a href="?page=3">3</a></div>'
  const fetcher = vi.fn(async () => new Response(html))
  vi.stubGlobal('fetch',fetcher)
  const page = await novelping.browse({page:2,genre:'Fantasy'})
  expect(fetcher).toHaveBeenCalledTimes(1)
  expect(page.hasNext).toBe(true)
  expect(page.results).toMatchObject([{sourceNovelId:'atlas',coverUrl:'https://images.novelping.com/novel/atlas.jpg?v=7',author:'K. Song',latestChapter:'76',sourceStatus:'Completed',category:'Fantasy'}])
})

it('falls back to the listing thumbnail when a portrait has not arrived yet',async () => {
  const request = vi.fn().mockResolvedValueOnce(new Response(null,{status:404}))
    .mockResolvedValueOnce(new Response('cover',{headers:{'content-type':'image/jpeg'}}))
  vi.stubGlobal('fetch',request)
  await novelping.asset({url:'https://images.novelping.com/novel/atlas.jpg?v=7'})
  expect(request.mock.calls[1][0]).toBe('https://images.novelping.com/novel_200_89/atlas.jpg?v=7')
})
