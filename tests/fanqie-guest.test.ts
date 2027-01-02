import { mkdtempDisposable, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { sourceFetch } from '../src/network-fetch'
import { readChapter } from '../packages/fanqie/reader'
import { device } from '../packages/fanqie/device'

const { commands, launch } = vi.hoisted(() => ({
  commands: vi.fn<(args: string[]) => string>(), launch: vi.fn()
}))
vi.mock('node:child_process', async importOriginal => ({
  ...await importOriginal<typeof import('node:child_process')>(),
  execFile: (_exe: string, args: string[], _opts: unknown, done: (...params: unknown[]) => void) => {
    try { done(null, { stdout: commands(args) }) } catch (error) { done(error) }
  },
  spawn: launch
}))
vi.mock('../src/network-fetch', () => ({ sourceFetch: vi.fn() }))
vi.mock('../src/source-browser', () => ({
  createSourceBrowser: () => ({
    hasManualWindow: () => false,
    profileDirectory: () => 'work/nonexistent-fanqie-test-profile',
    verificationTab: () => undefined
  })
}))
const fetcher = vi.mocked(sourceFetch)
const bookId = '7600000000000000001'
const id = '7600000000000000002'
const title = '第2章 春山'
const chapter = {
  bookId, itemId: id, title, isChapterLock: true, firstPassTime: '1700000000',
  content: '<p>春风&amp;雨</p><p>花</p>', chapterWordNumber: '10'
}
const full = { bookId, chapterId: id, title, paragraphs: ['春风&雨', '花开满山坡。'] }
const html = () => '<script>window.__INITIAL_STATE__=' + JSON.stringify({ reader: { chapterData: chapter } }) + ';</script>'
const apiUrl = 'https://api.fqnovel.com/reading/reader/full/v?book_id=' + bookId + '&item_id=' + id
const app = { readerMode: 'API + Android' }
const mockDevice = (args: string[]): string => {
  if (args[0] !== '-s' || args[1] !== 'emulator-5560') throw Error('Unknown device')
  switch (args[2]) {
    case 'get-state': return 'device\n'
    case 'emu': return 'InkrailFanqie\r\nOK\r\n'
    case 'shell':
      if (args[3] === 'getprop') return '1'
      if (args[3] === 'pm') return 'instrumentation:org.inkrail.fanqie/.Read (target=org.inkrail.fanqie)'
      if (args[3]?.startsWith('dumpsys')) return '    versionName=7.5.1.32\r\n'
      if (args[3]?.startsWith('am start')) return 'Starting: Intent'
      break
    case 'exec-out': return 'INSTRUMENTATION_RESULT: chapter=' +
      Buffer.from(JSON.stringify(full)).toString('base64') + '\nINSTRUMENTATION_CODE: -1\n'
  }
  throw Error('Unexpected command')
}

let fixture: Awaited<ReturnType<typeof mkdtempDisposable>>
let dir: string
const sdk = () => join(dir, 'android-sdk.txt')
const cached = () => join(dir, 'chapters', bookId, id + '.json')
const page = (mobile: () => Response) => fetcher.mockImplementation(async url => {
  if (String(url) === 'https://fanqienovel.com/api/reader/full?itemId=' + id) return Response.json({ code: 1 })
  if (String(url) === 'https://fanqienovel.com/reader/' + id) return new Response(html())
  if (String(url) === apiUrl) return mobile()
  throw Error('Unexpected HTTP call')
})
beforeEach(async () => {
  fixture = await mkdtempDisposable(join(tmpdir(), 'inkrail-fanqie-'))
  dir = fixture.path
  commands.mockReset()
  commands.mockImplementation(mockDevice)
  fetcher.mockReset()
  launch.mockReset()
})
afterEach(async () => {
  await fixture.remove()
  expect(launch).not.toHaveBeenCalled()
})

describe('Fanqie guest reader boundaries', () => {
  it('requires an explicit local SDK path even when Android is enabled', async () => {
    for (const invalid of ['', '../other']) {
      if (invalid) await writeFile(sdk(), invalid)
      await expect(device(dir, new AbortController().signal)).rejects.toMatchObject({ code: 'WAITING_FOR_ACCESS' })
    }
    expect(commands).not.toHaveBeenCalled()
  })

  it('refuses a different emulator before sending any shell command', async () => {
    await writeFile(sdk(), dir)
    commands.mockImplementation(args => args[2] === 'emu' ? 'Other\nOK' : mockDevice(args))
    await expect(device(dir, new AbortController().signal)).rejects.toMatchObject({ code: 'WAITING_FOR_ACCESS' })
    expect(commands.mock.calls.map(([args]) => args[2])).toEqual(['get-state', 'emu'])
  })

  it('does not start an offline emulator without a local quick boot marker', async () => {
    await writeFile(sdk(), dir)
    commands.mockReturnValue('offline')
    await expect(device(dir, new AbortController().signal)).rejects.toThrow()
    expect(commands).toHaveBeenCalledOnce()
  })

  it('respects cancellation before contacting a device', async () => {
    await writeFile(sdk(), dir)
    await writeFile(join(dir, 'android-quickboot.txt'), 'InkrailFanqie')
    await expect(device(dir, AbortSignal.abort())).rejects.toThrow()
    expect(commands).not.toHaveBeenCalled()
  })
})

describe('Fanqie guest reader integration', () => {
  it('sends only the two public IDs to the first-party API and revalidates the cache', async () => {
    const good = () => Response.json({ code: 0, data: { title, content: full.paragraphs.join('\n') } })
    page(good)
    const context = { dataDir: dir, config: app }
    expect((await readChapter(id, bookId, context)).paragraphs).toEqual(full.paragraphs)
    const call = fetcher.mock.calls.at(-1)!
    expect(call[0]).toBe(apiUrl)
    expect(call[1]?.headers).toEqual({ accept: 'application/json' })
    expect(call[1]?.redirect).toBe('manual')
    expect(JSON.parse(await readFile(cached(), 'utf8'))).toEqual(full)
    expect((await readChapter(id, bookId, context)).paragraphs).toEqual(full.paragraphs)
    expect(fetcher.mock.calls.filter(([url]) => url === apiUrl)).toHaveLength(1)
    await writeFile(cached(), JSON.stringify({ ...full, paragraphs: ['春风&雨', '花'] }))
    expect((await readChapter(id, bookId, context)).paragraphs).toEqual(full.paragraphs)
    expect(fetcher.mock.calls.filter(([url]) => url === apiUrl)).toHaveLength(2)
    expect(commands).not.toHaveBeenCalled()
  })

  it('stops at a mobile rate limit even with a configured emulator', async () => {
    await writeFile(sdk(), dir)
    page(() => new Response('', { status: 429, headers: { 'retry-after': '3' } }))
    await expect(readChapter(id, bookId, { dataDir: dir, config: app })).rejects.toMatchObject({ statusCode: 429 })
    expect(commands).not.toHaveBeenCalled()
  })

  it('does not open Android in the default mode or store an excerpt', async () => {
    await writeFile(sdk(), dir)
    page(() => Response.json({ code: 0, data: { title, content: chapter.content } }))
    await expect(readChapter(id, bookId, { dataDir: dir })).rejects.toMatchObject({ code: 'WAITING_FOR_ACCESS' })
    expect(commands).not.toHaveBeenCalled()
    await expect(readFile(cached())).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('stops before launching the reader on an unrecognized app build', async () => {
    await writeFile(sdk(), dir)
    commands.mockImplementation(args => args[3]?.startsWith('dumpsys') ? 'versionName=unknown' : mockDevice(args))
    page(() => Response.json({ code: 1 }))
    await expect(readChapter(id, bookId, { dataDir: dir, config: app })).rejects.toMatchObject({ code: 'WAITING_FOR_ACCESS' })
    expect(commands.mock.calls.some(([args]) => args[3]?.startsWith('am start'))).toBe(false)
  })

  it('uses the already running guest only once when two callers request the same chapter', async () => {
    await writeFile(sdk(), dir)
    page(() => Response.json({ code: 1 }))
    const run = () => readChapter(id, bookId, { dataDir: dir, config: app })
    for (const result of await Promise.all([run(), run()])) expect(result.paragraphs).toEqual(full.paragraphs)
    expect(commands.mock.calls.filter(([args]) => args[2] === 'exec-out')).toHaveLength(1)
    expect(JSON.parse(await readFile(cached(), 'utf8'))).toEqual(full)
  })

  it('backs off an empty or challenged guest endpoint without following redirects', async () => {
    vi.resetModules()
    const { readChapter } = await import('../packages/fanqie/reader')
    page(() => new Response('', { status: 200, headers: { 'bdturing-verify': '1' } }))
    for (let i = 0; i < 2; i++) {
      await expect(readChapter(id, bookId, { dataDir: dir })).rejects.toMatchObject({ code: 'WAITING_FOR_ACCESS' })
    }
    expect(fetcher.mock.calls.filter(([url]) => url === apiUrl)).toHaveLength(1)
    expect(commands).not.toHaveBeenCalled()
  })
})
