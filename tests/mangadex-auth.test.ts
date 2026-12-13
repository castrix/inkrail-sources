import { describe, it, expect, vi } from 'vitest'
import { createMangaDexAuth } from '../src/mangadex-auth'

const ctx = { config: { authentication: 'personal', clientId: 'personal-client-fixture', clientSecret: 'fixture-secret', username: 'fixture-user', password: 'fixture-password' } }
const token = (access_token: string, refresh_token?: string) => new Response(JSON.stringify({ access_token, refresh_token, expires_in: 900 }))

describe('MangaDex OAuth', () => {
  it('shares concurrent login, caches tokens, and refreshes without sending the password', async () => {
    let now = 0
    const fetcher = vi.fn().mockResolvedValueOnce(token('first', 'refresh')).mockResolvedValueOnce(token('second'))
    const auth = createMangaDexAuth(fetcher, () => now)
    expect(await Promise.all([auth.token(ctx), auth.token(ctx)])).toEqual(['first', 'first'])
    expect(await auth.token(ctx)).toBe('first')
    expect(fetcher).toHaveBeenCalledTimes(1)
    const [url, init] = fetcher.mock.calls[0]
    expect(url).toBe('https://auth.mangadex.org/realms/mangadex/protocol/openid-connect/token')
    expect(init).toMatchObject({ method: 'POST', redirect: 'error', headers: { 'content-type': 'application/x-www-form-urlencoded' } })
    expect(Object.fromEntries(new URLSearchParams(init.body))).toEqual({ grant_type: 'password', client_id: ctx.config.clientId, client_secret: ctx.config.clientSecret, username: ctx.config.username, password: ctx.config.password })
    now = 880000
    expect(await auth.token(ctx)).toBe('second')
    expect(Object.fromEntries(new URLSearchParams(fetcher.mock.calls[1][1].body))).toEqual({ grant_type: 'refresh_token', refresh_token: 'refresh', client_id: ctx.config.clientId, client_secret: ctx.config.clientSecret })
  })

  it('logs in again when a refresh token is rejected and never exposes auth response details', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(token('first', 'old')).mockResolvedValueOnce(new Response('fixture-secret', { status: 400 })).mockResolvedValueOnce(token('second', 'new'))
    const auth = createMangaDexAuth(fetcher)
    await auth.token(ctx); auth.invalidate('first')
    expect(await auth.token(ctx)).toBe('second')
    expect(new URLSearchParams(fetcher.mock.calls[2][1].body).get('grant_type')).toBe('password')
    const failed = createMangaDexAuth(vi.fn().mockResolvedValue(new Response('fixture-password', { status: 401 })))
    await expect(failed.token(ctx)).rejects.toThrow('authentication failed (HTTP 401)')
    try { await failed.token(ctx) } catch (error: any) { expect(error.message).not.toContain('fixture-password') }
  })

  it('keeps public access anonymous and rejects incomplete credentials before sending anything', async () => {
    const fetcher = vi.fn()
    const auth = createMangaDexAuth(fetcher)
    expect(await auth.token({ config: {} })).toBeUndefined()
    await expect(auth.token({ config: { authentication: 'personal', clientId: ctx.config.clientId } })).rejects.toThrow('requires client ID')
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('discards tokens when the account changes and rejects malformed token responses', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(token('first')).mockResolvedValueOnce(token('second')).mockResolvedValueOnce(new Response(JSON.stringify({ access_token: 'bad\r\nheader', expires_in: 900 })))
    const auth = createMangaDexAuth(fetcher)
    await auth.token(ctx)
    expect(await auth.token({ config: { ...ctx.config, username: 'different' } })).toBe('second')
    await expect(auth.token(ctx)).rejects.toThrow('invalid authentication response')
  })
})
