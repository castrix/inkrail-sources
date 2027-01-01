import { afterEach, expect, it, vi } from 'vitest'
import source from '../packages/wtr-lab'
import { sourceFetch } from '../src/network-fetch'
import { parseLink } from '../packages/wtr-lab/links'
import { verificationPage } from '../packages/wtr-lab/session'
import { readerTarget } from '../packages/wtr-lab/reader'

vi.mock('../src/network-fetch', () => ({ sourceFetch:vi.fn() }))
const fetcher = vi.mocked(sourceFetch)
const row = {
  id:57, raw_id:202, slug:'long-rail', status:1, genres:[1,9], tags:[29], chapter_count:104,
  data:{title:'%{Rail|alternate} to Dawn', author:'A. Li', image:'https://img.wtr-lab.com/cdn/series/dawn.jpg', description:'A train journey.'}
}
const html = (value:unknown) => new Response('<script id="__NEXT_DATA__" type="application/json">' +
  JSON.stringify({props:{pageProps:value}}) + '</script>')
const book = (id:number) => html({serie:{serie_data:{...row,raw_id:id}},tags:[{title:'Journey'}]})
const listing = () => html({series:[row],count:'21',tags:{ungrouped:[{value:29,label:'Journey'},{value:56,label:'Hidden Power'}]}})
afterEach(()=>fetcher.mockReset())

it('uses stable public novel IDs, searchable names and the real finder fields', async () => {
  fetcher.mockImplementation(async ()=>listing())
  const result = await source.browse({page:2,query:'sun & sea',genre:'Fantasy',excludeGenre:'Horror',status:'completed',
    sort:'rating',order:'ascending',minChapters:'200',minRating:'4.3',minReviews:'10'})
  const url = new URL(String(fetcher.mock.calls[0][0]))
  expect(url.pathname).toBe('/en/novel-finder')
  expect(Object.fromEntries(url.searchParams)).toEqual({release_status:'released',text:'sun & sea',gi:'9',ge:'14',status:'completed',
    orderBy:'rating',order:'asc',page:'2',minc:'200',minr:'4.3',minrc:'10'})
  expect(result.hasNext).toBe(true)
  expect(result.results).toMatchObject([{sourceNovelId:'202',titleOriginal:'Rail to Dawn',author:'A. Li',chapterCount:104,category:'Action, Fantasy',
    sourceStatus:'Completed',tags:['Journey'],sourceUrl:'https://wtr-lab.com/en/novel/202/long-rail'}])
  expect((await source.search({page:3,tag:'journey',excludeTag:'Hidden Power'})).hasNext).toBe(false)
  const filtered = new URL(String(fetcher.mock.calls.at(-1)?.[0]))
  expect(filtered.searchParams.get('ti')).toBe('29')
  expect(filtered.searchParams.get('te')).toBe('56')
  expect(fetcher).toHaveBeenCalledTimes(2)
  await expect(source.browse({tag:'Not a valid tag'})).rejects.toThrow(/tag/)
  await expect(source.browse({genre:'Fantasy',excludeGenre:'Fantasy'})).rejects.toThrow(/different genres/)
})

it('validates novel and chapter links and restricts browser handoff to canonical links',async () => {
  const href='https://wtr-lab.com/id/novel/202/long-rail/chapter-3?service=ai#text'
  expect(source.resolve({url:href})).toEqual({id:'202'})
  expect(verificationPage(href)).toBe('https://wtr-lab.com/en/novel/202/long-rail/chapter-3')
  expect(()=>readerTarget({id:'87',bookId:'44',url:href})).toThrow(/does not belong/)
  for (const invalid of ['http://wtr-lab.com/en/novel/1/a','https://user@wtr-lab.com/en/novel/1/a',
    'https://wtr-lab.com.invalid/novel/1/a','https://wtr-lab.com/en/novel/44/a/unknown','https://wtr-lab.com/en/novel/44/a%2fb']) {
    expect(()=>parseLink(invalid)).toThrow()
    expect(verificationPage(invalid)).toBe('https://wtr-lab.com/en/novel-list')
  }
  expect((await source.browser({action:'status'})).status).toBe('CLOSED')
  expect(source.verificationTab()).toBeUndefined()
  expect(fetcher).not.toHaveBeenCalled()
})

it('starts full ranges with the metadata request, validates changed counts and uses the exact tail', async () => {
  fetcher.mockResolvedValueOnce(html({series:[{...row,raw_id:713,chapter_count:680}],count:'1'}))
  await source.browse({page:1})
  const first:number[] = []
  let ready = false
  const ranges:number[][] = []
  fetcher.mockImplementation(async input=>{
    const url = new URL(String(input))
    if (!url.pathname.startsWith('/api/')) {
      await new Promise(resolve=>setTimeout(resolve,10))
      ready = true
      return html({serie:{serie_data:{...row,raw_id:713,chapter_count:243}}})
    }
    const start=Number(url.searchParams.get('start')),end=Number(url.searchParams.get('end'))
    if(!ready) first.push(start)
    ranges.push([start,end])
    const length=Math.max(0,Math.min(end,243)-start+1)
    return Response.json({chapters:Array.from({length},(_,i)=>({order:start+i,id:5000+start+i}))})
  })
  const dir = await source.chapters({id:'713'})
  expect(first).toEqual([1,101,201,301])
  expect(ranges.at(-1)).toEqual([201,243])
  expect(dir.chapters.length).toBe(243)
  expect(dir.chapters.at(-1)?.sourceChapterId).toBe('5243')
})

it('uses a known catalog path and orders five concurrent ranges without truncation', async () => {
  fetcher.mockResolvedValueOnce(html({series:[{...row,raw_id:712}],count:'1'}))
  await source.browse({page:1})
  let active = 0, peak = 0
  fetcher.mockImplementation(async input=>{
    const url = new URL(String(input))
    if (!url.pathname.startsWith('/api/')) {
      expect(url.pathname).toBe('/en/novel/712/long-rail')
      return html({serie:{serie_data:{...row,raw_id:712,chapter_count:612}}})
    }
    const start=Number(url.searchParams.get('start')), end=Number(url.searchParams.get('end'))
    peak=Math.max(peak,++active)
    await new Promise(resolve=>setTimeout(resolve, start===1?15:5))
    active--
    return Response.json({chapters:Array.from({length:end-start+1},(_,i)=>({order:start+i,id:1000+start+i}))})
  })
  const dir = await source.chapters({id:'712'})
  expect(dir.chapters.length).toBe(612)
  expect(dir.chapters[611].position).toBe(612)
  expect(peak).toBe(5)
})

it('shares one book request and orders all ranges even when they come back in reverse', async () => {
  fetcher.mockImplementation(async href=>{
    const url = new URL(String(href))
    if (!url.pathname.startsWith('/api/')) return book(202)
    const start = Number(url.searchParams.get('start')), end = Number(url.searchParams.get('end'))
    if (start===1) await new Promise(resolve=>setTimeout(resolve,12))
    return Response.json({chapters:Array.from({length:end-start+1},(_,i)=>({order:end-i,id:1000+end-i,title:'Ch '+(end-i)}))})
  })
  const [meta,dir]=await Promise.all([source.metadata({id:'202'}),source.chapters({id:'202'})])
  expect(meta).toMatchObject({sourceNovelId:'202',tags:['Journey'],description:'A train journey.'})
  expect(fetcher).toHaveBeenCalledTimes(3)
  expect(dir.complete).toBe(true)
  expect(dir.chapters).toHaveLength(104)
  expect(dir.chapters[0]).toMatchObject({position:1,sourceChapterId:'1001',sourceUrl:'https://wtr-lab.com/en/novel/202/long-rail/chapter-1'})
  expect(dir.chapters[103]).toMatchObject({position:104,sourceChapterId:'1104',titleOriginal:'Ch 104'})
})

it('rejects duplicate or missing chapters and stale book redirects',async () => {
  fetcher.mockImplementation(async href=>String(href).includes('/api/') ? Response.json({chapters:[]}) : book(303))
  await expect(source.chapters({id:'303'})).rejects.toThrow(/incomplete/)
  fetcher.mockImplementation(async href=>String(href).includes('/api/') ? Response.json({chapters:[{id:44,order:1},{id:44,order:2}]}) : book(304))
  await expect(source.chapters({id:'304'})).rejects.toThrow(/inconsistent/)
  await expect(source.metadata({id:'305'})).rejects.toThrow(/different novel/)
})

it('only follows the known cover relay and rejects HTML and foreign image hosts', async () => {
  const url=row.data.image
  fetcher.mockResolvedValueOnce(Response.redirect('https://wtr-lab.com/api/v2/img?src=cover',301))
    .mockResolvedValueOnce(Response.redirect('https://img.wtr-lab.com/sized/image.jpg',307))
    .mockResolvedValueOnce(new Response('picture',{headers:{'content-type':'image/jpeg'}}))
  expect((await source.asset({url})).base64).toBe(Buffer.from('picture').toString('base64'))
  fetcher.mockResolvedValueOnce(Response.redirect('https://unrelated.invalid/image'))
  await expect(source.asset({url})).rejects.toThrow(/Unexpected/)
  await expect(source.asset({url:'https://other.invalid/cdn/p.png'})).rejects.toThrow(/Unknown/)
  fetcher.mockResolvedValueOnce(new Response('<html>Access required</html>'))
  await expect(source.asset({url})).rejects.toThrow(/unavailable/)
})
