import { afterEach,expect,it,vi } from 'vitest'
import { sourceIpv4Addresses } from '../src/scraper-dns'

afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs()})
it('shares a cold DNS lookup for a burst of requested pages and respects the result TTL',async()=>{
  vi.stubEnv('SCRAPER_DNS_ENABLED','true')
  const request = vi.fn(async () => {
    await new Promise(resolve=>setTimeout(resolve,10))
    return Response.json({Status:0,Answer:[{type:1,TTL:90,data:'203.0.113.41'}]})
  })
  vi.stubGlobal('fetch',request)
  const lists = await Promise.all(Array.from({length:12},()=>sourceIpv4Addresses('cdn.example.test')))
  expect(lists.every(items=>items[0]==='203.0.113.41')).toBe(true)
  await sourceIpv4Addresses('CDN.example.test')
  expect(request).toHaveBeenCalledOnce()
})
