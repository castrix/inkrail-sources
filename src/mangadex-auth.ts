import { createHash } from 'node:crypto'

const TOKEN_URL = 'https://auth.mangadex.org/realms/mangadex/protocol/openid-connect/token'
type Context = { config: Record<string, string>; signal?: AbortSignal }
type Tokens = { accessToken: string; refreshToken?: string; expires: number }

export function createMangaDexAuth(fetcher: typeof fetch, now = Date.now) {
  let identity = ''
  let tokens: Tokens | undefined
  let pending: Promise<string> | undefined

  function credentials(ctx: Context) {
    const mode = ctx.config.authentication || 'public'
    if (!['public', 'personal'].includes(mode)) throw new Error('Invalid MangaDex authentication mode')
    if (mode === 'public') return undefined
    const { clientId, clientSecret, username, password } = ctx.config
    if (!clientId?.trim() || !clientSecret || !username?.trim() || !password) {
      throw new Error('MangaDex personal authentication requires client ID, client secret, username, and password. Configure all four credentials in Extensions or the private .env file.')
    }
    if (!clientId.trim().startsWith('personal-client-')) throw new Error('Expected a MangaDex personal-client ID')
    return { client_id: clientId.trim(), client_secret: clientSecret, username: username.trim(), password }
  }

  async function request(fields: Record<string, string>, ctx: Context) {
    const signal = ctx.signal ? AbortSignal.any([ctx.signal, AbortSignal.timeout(20000)]) : AbortSignal.timeout(20000)
    const response = await fetcher(TOKEN_URL, {
      method: 'POST', redirect: 'error', signal,
      headers: { 'User-Agent': 'Inkrail-MangaDex/1.1', 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams(fields).toString()
    })
    // Never expose the response body: an authentication service can echo credentials.
    if (!response.ok) {
      await response.body?.cancel()
      throw Object.assign(new Error(`MangaDex authentication failed (HTTP ${response.status}). Check the account credentials and that the personal client is approved.`), { statusCode: response.status, code: 'MANGADEX_AUTH_FAILED' })
    }
    let value: any
    try { value = await response.json() } catch { throw new Error('MangaDex returned an invalid authentication response') }
    if (typeof value.access_token !== 'string' || !value.access_token || /[\r\n]/.test(value.access_token) || !Number.isFinite(value.expires_in) || value.expires_in <= 0) {
      throw new Error('MangaDex returned an invalid authentication response')
    }
    return {
      accessToken: value.access_token,
      refreshToken: typeof value.refresh_token === 'string' && value.refresh_token ? value.refresh_token : undefined,
      expires: now() + Math.max(0, value.expires_in * 1000 - 30000)
    }
  }

  async function token(ctx: Context): Promise<string | undefined> {
    const creds = credentials(ctx)
    if (!creds) return undefined
    const key = createHash('sha256').update(JSON.stringify(creds)).digest('hex')
    if (key !== identity) {
      // A runner has one source configuration; do not reuse tokens after reconfiguration.
      identity = key; tokens = undefined; pending = undefined
    }
    ctx.signal?.throwIfAborted()
    if (tokens && tokens.expires > now()) return tokens.accessToken
    if (pending) return pending
    const previous = tokens
    const task = (async () => {
      let next: Tokens
      if (previous?.refreshToken) {
        try {
          next = await request({ grant_type: 'refresh_token', refresh_token: previous.refreshToken, client_id: creds.client_id, client_secret: creds.client_secret }, ctx)
          next.refreshToken ||= previous.refreshToken
        } catch (error: any) {
          if (![400, 401].includes(error.statusCode) || ctx.signal?.aborted) throw error
          next = await request({ grant_type: 'password', ...creds }, ctx)
        }
      } else next = await request({ grant_type: 'password', ...creds }, ctx)
      if (identity === key) tokens = next
      return next.accessToken
    })()
    pending = task
    try { return await task } finally { if (pending === task) pending = undefined }
  }

  return {
    token,
    invalidate(accessToken: string) { if (tokens?.accessToken === accessToken) tokens.expires = 0 }
  }
}
