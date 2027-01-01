import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium, type BrowserContext, type Page } from 'playwright'
import { dataRoot } from './storage'
import { scraperProxyUrl } from './scraper-dns'

type ManualBrowserState = {
  status: 'CLOSED' | 'OPENING' | 'READY' | 'VERIFICATION_REQUIRED' | 'ERROR'
  url: string | null
  title: string | null
  message: string | null
  checkedAt: string
  canClose: boolean
}

// Each extension owns a separate browser profile and only a user action can
// open a visible window. Headless work reuses the saved session after closing.
export function createSourceBrowser(options: {
  name: string
  localBrowser?: () => { executablePath: string, env: Record<string,string> }
  allowRetarget?: boolean
  locale: string
  verificationPage: (hint?: string) => string
  ready: (page: Page, target: string) => Promise<boolean>
}) {
  let instanceContext: BrowserContext | undefined
  let headful = false
  let manualPage: Page | undefined
  let welcomePage: Page | undefined

  function state(status: ManualBrowserState['status'], values: Partial<ManualBrowserState> = {}): ManualBrowserState {
    const next = { status, url: null, title: null, message: null, checkedAt: new Date().toISOString(), canClose: !!manualPage && !manualPage.isClosed(), ...values }
    return next
  }

  async function requiresVerification(page: Page, title: string) {
    if (/Just a moment|Attention Required|Verify you are human|captcha/i.test(title)) return true
    const challengeSelectors = ['#challenge-running', '.cf-chl-widget', '.cf-turnstile', 'iframe[src*="challenges.cloudflare.com"]']
    for (const selector of challengeSelectors) {
      if (await page.locator(selector).first().isVisible().catch(() => false)) return true
    }
    return page.getByText(/Verify you are human|checking your browser|complete the security check/i).first().isVisible().catch(() => false)
  }

  function profileDirectory() {
    const name = (process.env.INKRAIL_BROWSER_PROFILE || options.name).replace(/[^a-zA-Z0-9_-]/g, '_')
    return resolve(dataRoot(), 'browser-profiles', name)
  }

  // Only an active, user-opened window should take priority over a normal page
  // request. An existing profile may belong to a closed window or an idle worker.
  function hasManualWindow() {
    return !!manualPage && !manualPage.isClosed()
  }

  let switching: Promise<BrowserContext> | undefined
  async function context(headless: boolean): Promise<BrowserContext> {
    if (switching) {
      await switching
      return context(headless)
    }
    // A download may share the manual window's profile. It must never tear down
    // a verification in progress just to change the browser's display mode.
    if (instanceContext && (headless || headful)) return instanceContext
    switching = launch(headless)
    try { return await switching } finally { switching = undefined }
  }

  async function launch(headless: boolean) {
    if (instanceContext) await instanceContext.close()
    const profile = profileDirectory()
    await mkdir(profile, { recursive: true })
    const proxyUrl = await scraperProxyUrl()
    const instance = await chromium.launchPersistentContext(profile, {
      headless,
      ...(options.localBrowser ? { ...options.localBrowser(), chromiumSandbox:true, acceptDownloads:false } : {}),
      viewport: { width: 1280, height: 900 },
      locale: options.locale,
      ...(proxyUrl ? { proxy: { server: proxyUrl } } : {})
    })
    instanceContext = instance
    headful = !headless
    // Only reuse Chromium's fresh launch tab once. A later blank page may
    // already belong to a worker that has not started navigating yet.
    welcomePage = headful ? instance.pages().find(page => page.url() === 'about:blank') : undefined
    instance.on('close', () => {
      if (instanceContext !== instance) return
      instanceContext = undefined
      manualPage = undefined
      welcomePage = undefined
      state('CLOSED')
    })
    return instance
  }

  let verificationPage: string | undefined
  // Only the owner-opened tab can be viewed. Never fall back to another page
  // in the profile (downloads may be running in the same browser context).
  function verificationTab(): Page | undefined {
    if (!manualPage || manualPage.isClosed() || !verificationPage) return
    const current = URL.parse(manualPage.url())
    if (current?.protocol === 'https:' && !current.username && !current.password &&
        current.origin === new URL(verificationPage).origin) return manualPage
  }

  async function open(hint?: string, viewport?: { width:number; height:number }) {
    const url = options.verificationPage(hint)
    state('OPENING')
    try {
      const browser = await context(false)
      const current = manualPage
      if (current && !current.isClosed()) {
        if (hint && options.allowRetarget && url !== verificationPage) {
          verificationPage = url
          await current.goto(url, { waitUntil:'domcontentloaded', timeout:45_000 })
        }
        await current.bringToFront()
        return status()
      }
      const blank = welcomePage
      welcomePage = undefined
      const page = blank && !blank.isClosed() && blank.url() === 'about:blank' ? blank : await browser.newPage()
      // Size a new manual tab before the site renders. Reattaching the phone
      // to an existing tab must not reload or reinitialize the document.
      if (viewport) await page.setViewportSize(viewport)
      manualPage = page
      verificationPage = url
      await page.goto(url, { waitUntil:'domcontentloaded', timeout:45_000 })
      await page.bringToFront()
      return status()
    } catch {
      return state('ERROR', { message:'The browser window could not be opened.' })
    }
  }

  async function close() {
    const page = manualPage
    const instance = instanceContext
    if (page && !page.isClosed()) {
      if (instance && instance.pages().length === 1) await instance.close()
      else await page.close()
    }
    if (manualPage === page) manualPage = undefined
    verificationPage = undefined
    return state('CLOSED')
  }

  async function status(): Promise<ManualBrowserState> {
    const page = manualPage
    if (!page || page.isClosed()) return state('CLOSED')
    try {
      const title = await page.title()
      if (await requiresVerification(page, title)) return state('VERIFICATION_REQUIRED')
      if (verificationPage && !await options.ready(page, verificationPage)) return state('VERIFICATION_REQUIRED')
      return state('READY')
    } catch {
      return state(page.isClosed() ? 'CLOSED' : 'ERROR')
    }
  }

  async function closeIdle() {
    if (switching || hasManualWindow()) return false
    if (instanceContext) await instanceContext.close()
    return true
  }

  return { context, hasManualWindow, open, close, closeIdle, status, verificationTab, profileDirectory }
}
