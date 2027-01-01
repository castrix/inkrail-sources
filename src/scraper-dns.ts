import { createServer, type Server } from 'node:http'
import { isIP, connect, type Socket } from 'node:net'

type CacheEntry = { addresses: string[], expiresAt: number }
type ProxyState = { server: Server, url: string, port: number, resolverServers: string[], cache: Map<string, CacheEntry>, pending: Map<string, Promise<string[]>> }

const globalDns = globalThis as unknown as { inkrailScraperDns?: Promise<ProxyState> }

function configuredServers() {
  const servers = (process.env.SCRAPER_DNS_SERVERS || '1.1.1.1,1.0.0.1').split(',').map(server => server.trim())
  if (!servers.length || servers.some(server => !isIP(server))) throw new Error('DNS servers must be comma-separated IP addresses of JSON DoH resolvers.')
  return servers
}

function authority(value: string) {
  if (value.startsWith('[')) {
    const closing = value.indexOf(']')
    return { host: value.slice(1, closing), port: Number(value.slice(closing + 2)) || 443 }
  }
  const separator = value.lastIndexOf(':')
  return { host: separator > 0 ? value.slice(0, separator) : value, port: separator > 0 ? Number(value.slice(separator + 1)) || 443 : 443 }
}

async function resolveHost(state: ProxyState, host: string) {
  if (host.toLowerCase() === "localhost") return ["127.0.0.1"]
  if (isIP(host)) return [host]
  const key = host.toLowerCase()
  const cached = state.cache.get(key)
  if (cached && cached.expiresAt > Date.now()) return cached.addresses
  const pending = state.pending.get(key)
  if (pending) return pending
  const lookup = resolveUncached(state, key).finally(() => state.pending.delete(key))
  state.pending.set(key, lookup)
  return lookup
}

async function resolveUncached(state: ProxyState, key: string) {
  let lastError: unknown
  for (const server of state.resolverServers) {
    try {
      const response = await fetch(`https://${isIP(server) === 6 ? `[${server}]` : server}/dns-query?name=${encodeURIComponent(key)}&type=A`, {
        headers: { accept: 'application/dns-json' }, signal: AbortSignal.timeout(8_000)
      })
      if (!response.ok) throw new Error(`DNS-over-HTTPS returned HTTP ${response.status}`)
      const payload = await response.json() as { Status?: number, Answer?: Array<{ type?: number, TTL?: number, data?: string }> }
      if (payload.Status !== 0) throw new Error(`DNS-over-HTTPS returned DNS status ${payload.Status}`)
      const records = (payload.Answer || []).filter(record => record.type === 1 && record.data && isIP(record.data) === 4)
      if (!records.length) throw new Error(`DNS-over-HTTPS returned no IPv4 addresses for ${key}`)
      const ttl = Math.max(0, Math.min(300, ...records.map(record => record.TTL ?? 60)))
      const addresses = records.map(record => record.data!)
      state.cache.set(key, { addresses, expiresAt: Date.now() + ttl * 1000 })
      return addresses
    } catch (error) { lastError = error }
  }
  throw lastError instanceof Error ? lastError : new Error(`Inkrail DNS could not resolve ${key}`)
}

function openSocket(addresses: string[], port: number, closed: () => boolean) {
  return new Promise<Socket>((resolve, reject) => {
    let cursor = 0
    let lastError: Error | undefined
    const attempt = () => {
      if (closed()) return reject(new Error('DNS proxy client closed'))
      const address = addresses[cursor++]
      if (!address) return reject(lastError || new Error('No resolved address accepted the connection'))
      const socket = connect({ host: address, port })
      socket.setTimeout(15_000)
      // Only a failed dial may advance to another address. Once CONNECT has
      // succeeded the browser owns the tunnel, even when navigation cancels it.
      const retry = (error: Error) => { lastError = error; attempt() }
      socket.once('error', retry)
      socket.once('connect', () => {
        socket.off('error', retry)
        socket.setTimeout(0)
        resolve(socket)
      })
      socket.once('timeout', () => socket.destroy(new Error(`Connection to ${address}:${port} timed out`)))
    }
    attempt()
  })
}

async function startProxy(): Promise<ProxyState> {
  const resolverServers = configuredServers()
  const cache = new Map<string, CacheEntry>()
  const server = createServer((_request, response) => {
    response.writeHead(501, { 'content-type': 'text/plain' })
    response.end('Inkrail DNS proxy accepts HTTPS CONNECT requests only.')
  })
  const state = { server, url: '', port: 0, resolverServers, cache, pending: new Map<string, Promise<string[]>>() }
  server.on('connect', (request, client, head) => {
    client.on('error', () => undefined)
    const target = authority(request.url || '')
    const closed = () => client.destroyed || client.readableEnded || client.writableEnded
    void resolveHost(state, target.host).then(addresses => openSocket(addresses, target.port, closed)).then(upstream => {
      upstream.on('error', () => client.destroy())
      if (closed()) { upstream.destroy(); return }
      client.on('close', () => upstream.destroy())
      client.write('HTTP/1.1 200 Connection Established\r\nProxy-Agent: Inkrail\r\n\r\n')
      if (head.length) upstream.write(head)
      upstream.pipe(client)
      client.pipe(upstream)
    }).catch(error => {
      if (closed()) return
      client.end(`HTTP/1.1 502 Bad Gateway\r\nContent-Type: text/plain\r\nConnection: close\r\n\r\n${error instanceof Error ? error.message : String(error)}`)
    })
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve())
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Inkrail DNS proxy did not receive a TCP port')
  state.port = address.port
  state.url = `http://127.0.0.1:${address.port}`
  server.unref()
  return state
}

export async function scraperProxyUrl() {
  if (process.env.SCRAPER_DNS_ENABLED === 'false') return undefined
  globalDns.inkrailScraperDns ||= startProxy().catch(error => { globalDns.inkrailScraperDns = undefined; throw error })
  return (await globalDns.inkrailScraperDns).url
}

export async function scraperDnsStatus() {
  if (process.env.SCRAPER_DNS_ENABLED === 'false') return { enabled: false, resolverServers: [], cacheEntries: 0, proxyPort: null }
  globalDns.inkrailScraperDns ||= startProxy().catch(error => { globalDns.inkrailScraperDns = undefined; throw error })
  const state = await globalDns.inkrailScraperDns
  return { enabled: true, mode: 'dns-over-https', resolverServers: state.resolverServers, cacheEntries: state.cache.size, proxyPort: state.port }
}


// Return the same addresses used by the source transport so callers can pin a
// public image request to a validated address without a second DNS lookup.
export async function sourceIpv4Addresses(host: string): Promise<string[]> {
  if (process.env.SCRAPER_DNS_ENABLED === 'false') {
    const { lookup } = await import('node:dns/promises')
    return (await lookup(host, { family: 4, all: true })).map(record => record.address)
  }
  await scraperProxyUrl()
  return resolveHost(await globalDns.inkrailScraperDns!, host)
}
