import { afterEach,expect,it,vi } from 'vitest'
import { connect, createServer, type Socket } from 'node:net'
import { once } from 'node:events'
import { setTimeout as pause } from 'node:timers/promises'
import { scraperDnsStatus, sourceIpv4Addresses } from '../src/scraper-dns'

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

it('never redials the next address after an established browser tunnel is reset',async()=>{
  vi.stubEnv('SCRAPER_DNS_ENABLED','true')
  vi.stubGlobal('fetch',async()=>Response.json({Status:0,Answer:[1,2].map(()=>({type:1,data:'127.0.0.1',TTL:0}))}))
  const peers:Socket[]=[]
  const server=createServer(socket=>{peers.push(socket);socket.on('error',()=>{})})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const address=server.address()
  if(!address || typeof address==='string')throw Error('Test listener missing')
  const {proxyPort}=await scraperDnsStatus()
  const client=connect(proxyPort!,'127.0.0.1')
  try {
    client.write('CONNECT forum-reset.example.test:'+address.port+' HTTP/1.1\r\nHost: forum-reset.example.test\r\n\r\n')
    const [reply]=await once(client,'data')
    expect(reply.toString()).toContain('200 Connection Established')
    const closed=new Promise<void>(resolve=>client.once('close',()=>resolve()))
    client.on('error',()=>{})
    peers[0]!.resetAndDestroy()
    await closed
    await pause(100)
    expect(peers).toHaveLength(1)
  } finally {
    client.destroy()
    for(const socket of peers)socket.destroy()
    server.close()
  }
})
