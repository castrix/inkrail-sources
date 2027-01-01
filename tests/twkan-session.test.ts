import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { describe, expect, it, vi } from 'vitest'
import type { BrowserContext } from 'playwright'

// A real disposable Chromium profile, with all web traffic fulfilled in memory.
// The local page stores an ordinary test preference and contains no account data.
const site = vi.hoisted(() => ({
  contexts: [] as BrowserContext[], modes: [] as boolean[], origins: [] as string[],
  profilePaths: [] as string[], pages: 0
}))
const direct = vi.hoisted(() => vi.fn())
vi.mock('impit', () => ({ Impit: class { fetch = direct } }))
vi.mock('../src/scraper-dns', () => ({ scraperProxyUrl: async () => undefined }))
vi.mock('playwright', async original => {
  // In integration tests, exercise the exact Playwright runtime used by the host.
  const from = process.env.INKRAIL_TEST_HOST
  const { chromium }: typeof import('playwright') = from
    ? createRequire(resolve(from,'package.json'))('playwright')
    : await original<typeof import('playwright')>()
  return { chromium: {
    launchPersistentContext: async (directory:string, options: {headless:boolean}) => {
      site.profilePaths.push(directory)
      site.modes.push(options.headless)
      const ctx = await chromium.launchPersistentContext(directory, { headless:true, serviceWorkers:'block' })
      site.contexts.push(ctx)
      await ctx.route('**/*', async route => {
        const url = new URL(route.request().url())
        site.origins.push(url.origin)
        if (url.origin !== 'https://twkan.com') return route.abort()
        if (!url.pathname.startsWith('/txt/')) return route.fulfill({ contentType:'text/html', body:'<h1>Home</h1>' })
        site.pages++
        return route.fulfill({ contentType:'text/html',body:`<!doctype html><title>Test book</title>
          <h1>Test chapter</h1>
          <button onclick="localStorage.setItem('sample','yes'); showText()">Load test book</button>
          <script>
            function showText(){
              if(localStorage.getItem('sample')==='yes') document.body.innerHTML='<h1>Test chapter</h1><div id="txtcontent0">An ordinary first paragraph in a local book, about the train between two small towns.<br>Another ordinary paragraph, after the train arrives at the station and the doors open.</div>'
            }
            showText()
          </script>` })
      })
      return ctx
    }
  }}
})

import source from '../packages/twkan'
import { twkanVerificationPage } from '../src/browser'

describe('TWKAN on-demand browser profiles', () => {
  it('uses only a known chapter path on the source host', () => {
    expect(twkanVerificationPage('https://twkan.com/txt/42/9?x=1#here')).toBe('https://twkan.com/txt/42/9')
    for (const hint of ['https://twkan.com.evil.example/txt/42/9','https://evil.example@twkan.com/txt/42/9',
      'https://twkan.com/link','http://twkan.com/txt/42/9','https://twkan.com/txt/1/2/reply','file:///local']) {
      expect(twkanVerificationPage(hint)).toBe('https://twkan.com/')
    }
  })
  it('reuses a manual profile while open and after closing, without requiring the window for each chapter', async () => {
    const root = await mkdtemp(join(tmpdir(), 'inkrail-test-profile-'))
    const prev = process.env.DATA_DIR
    process.env.DATA_DIR=root
    direct.mockResolvedValue({ok:false,status:403,text:async()=>'<title>Just a moment</title>'})
    const url='https://twkan.com/txt/42/9'
    const browser = (action:string) => source.browser({ action, verificationUrl:url })
    try {
      expect((await browser('status')).status).toBe('CLOSED')
      expect(source.verificationTab()).toBeUndefined()
      expect(site.contexts.length).toBe(0)
      expect((await browser('open')).status).toBe('VERIFICATION_REQUIRED')
      const window = site.contexts[0].pages()[0]
      expect(source.verificationTab()).toBe(window)
      const worker = await site.contexts[0].newPage()
      expect(source.verificationTab()).toBe(window)
      await worker.close()
      expect(window.url()).toBe(url)
      await expect(source.chapter({url})).rejects.toThrow('WAITING_FOR_ACCESS')
      expect(site.pages).toBe(1)
      await window.getByText('Load test book').click()
      expect(await browser('status')).toMatchObject({status:'READY',canClose:true})
      expect((await source.chapter({url})).paragraphs).toHaveLength(2)
      expect(window.isClosed()).toBe(false)
      expect(site.modes).toEqual([false])
      const background = await site.contexts[0].newPage()
      await window.close()
      expect(source.verificationTab()).toBeUndefined()
      await browser('open')
      expect(source.verificationTab()).toBeDefined()
      expect(source.verificationTab()).not.toBe(background)
      expect(background.url()).toBe('about:blank')
      await background.close()
      expect((await browser('close')).status).toBe('CLOSED')
      expect(source.verificationTab()).toBeUndefined()
      expect((await browser('status')).status).toBe('CLOSED')
      expect(site.modes).toEqual([false])
      expect(direct).not.toHaveBeenCalled()
      // A previously opened profile must not force a worker into a challenged
      // browser if the source is already serving a readable response.
      direct.mockResolvedValueOnce({ok:true,status:200,url,text:async()=>'<h1>休息</h1><div class="txtnav">2026-12-12 作者：小李<div id="txtcontent0">請假一天</div></div><a href="/txt/42/10">Next</a>'})
      expect((await source.chapter({url})).paragraphs).toEqual(['請假一天'])
      expect(site.modes).toEqual([false])
      const books = await Promise.all([source.chapter({url}),source.chapter({url:'https://twkan.com/txt/42/10'})])
      expect(books.map(c=>c.paragraphs.length)).toEqual([2,2])
      expect(site.modes).toEqual([false,true])
      expect(direct).toHaveBeenCalledTimes(3)
      // Simulate closing Chromium directly on the PC, independent of Inkrail's close action.
      expect(await browser('open')).toMatchObject({status:'READY',canClose:true})
      expect(site.modes).toEqual([false,true,false])
      await site.contexts[2].close()
      expect(await browser('status')).toMatchObject({status:'CLOSED',canClose:false})
      expect(await browser('status')).toMatchObject({status:'CLOSED',canClose:false})
      expect(site.modes).toEqual([false,true,false])
      expect((await source.chapter({url})).paragraphs).toHaveLength(2)
      expect(site.modes).toEqual([false,true,false,true])
      expect(new Set(site.profilePaths).size).toBe(1)
      expect(new Set(site.origins)).toEqual(new Set(['https://twkan.com']))
      expect((await browser('status')).status).toBe('CLOSED')
    } finally {
      for(const ctx of site.contexts) await ctx.close().catch(()=>{})
      if (prev === undefined) delete process.env.DATA_DIR
      else process.env.DATA_DIR=prev
      await rm(root,{recursive:true,force:true,maxRetries:6})
    }
  }, 30000)
})
