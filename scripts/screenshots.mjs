// Screenshots of Kultr on the web (the desktop app shows the same pages),
// signed in to the demo server from scripts/demo/server.sh. Run by
// .github/workflows/screenshots.yml:
//
//   node scripts/screenshots.mjs <app address> <server address> <out folder>
//
// Every picture is taken even when an earlier one failed; problems go to
// <out>/log.txt. Needs the playwright package and its Chromium.
import { mkdirSync, appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'

const [app, server, out] = process.argv.slice(2)
if (!app || !server || !out) {
  console.error('usage: node scripts/screenshots.mjs <app address> <server address> <out folder>')
  process.exit(2)
}
mkdirSync(out, { recursive: true })
const log = (line) => {
  console.log(line)
  appendFileSync(join(out, 'log.txt'), line + '\n')
}

const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] })

// Kultr asks evropiani.com for news and GitHub for updates: not in pictures.
async function quiet(context) {
  await context.route(/evropiani\.com|kultr\.cc|api\.github\.com/, (route) => route.abort())
}

async function signIn(page) {
  await page.goto(`${app}/login`)
  await page.locator('#server').fill(server)
  await page.locator('#label').fill('Living room')
  await page.locator('#username').fill('demo')
  await page.locator('#password').fill('demo')
  await page.locator('form.login__card button[type=submit]').first().click()
  await page.waitForURL((url) => !url.pathname.endsWith('/login'), { timeout: 30_000 })
  await skipTour(page)
  const sync = page.getByRole('button', { name: 'Sync my library' })
  if (await sync.isVisible().catch(() => false)) await sync.click()
  // The library is synced when the sidebar counts the albums.
  await page.waitForFunction(() => /Albums\s*\d+/.test(document.body.innerText), null, { timeout: 120_000 }).catch(() => log('no album count after sync'))
  await page.waitForTimeout(1500)
}

async function skipTour(page) {
  for (const name of ['Skip', 'Start listening', 'Close']) {
    const button = page.getByRole('button', { name, exact: true })
    if (await button.first().isVisible().catch(() => false)) await button.first().click().catch(() => {})
  }
}

async function shot(page, name, prepare) {
  try {
    if (prepare) await prepare()
    await page.waitForTimeout(1200)
    await page.screenshot({ path: join(out, `${name}.png`) })
    log(`ok ${name}`)
  } catch (error) {
    log(`failed ${name}: ${String(error).split('\n')[0]}`)
    await page.screenshot({ path: join(out, `${name}-failed.png`) }).catch(() => {})
  }
}

async function go(page, path) {
  await page.goto(`${app}${path}`)
  await page.waitForLoadState('networkidle').catch(() => {})
  await skipTour(page)
}

async function openAlbum(page, title) {
  await go(page, '/albums')
  await page.getByText(title, { exact: true }).first().click()
  await page.waitForTimeout(800)
}

async function desktop(scheme) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme: scheme })
  await quiet(context)
  const page = await context.newPage()
  await signIn(page)
  const p = scheme === 'dark' ? 'dark-' : ''

  await shot(page, `${p}home`, () => go(page, '/'))
  await shot(page, `${p}albums`, () => go(page, '/albums'))
  if (scheme === 'dark') return context.close()

  await shot(page, 'artists', () => go(page, '/artists'))
  await shot(page, 'songs', () => go(page, '/songs'))
  await shot(page, 'playlists', () => go(page, '/playlists'))
  await shot(page, 'stations', () => go(page, '/stations'))
  await shot(page, 'planner', () => go(page, '/planner'))
  await shot(page, 'studio', () => go(page, '/studio'))
  await shot(page, 'settings', () => go(page, '/settings'))
  await shot(page, 'crates', () => go(page, '/crates'))
  await shot(page, 'home-settings', async () => {
    await go(page, '/')
    await page.getByRole('button', { name: 'Customise this page' }).first().click()
  })
  await page.keyboard.press('Escape')

  // An album playing, then the full player with InjeKt between two songs.
  await shot(page, 'album', async () => {
    await openAlbum(page, 'Northern Glass')
    await page.getByRole('button', { name: 'Play', exact: true }).first().click()
    await page.waitForTimeout(4000)
  })
  await shot(page, 'injekt', async () => {
    const on = page.getByRole('button', { name: 'Turn InjeKt on' })
    if (await on.first().isVisible().catch(() => false)) await on.first().click()
    await page.getByRole('button', { name: 'Open the full player' }).first().click()
    await page.waitForTimeout(800)
    await page.getByRole('tab', { name: 'InjeKt' }).or(page.getByRole('button', { name: 'InjeKt', exact: true })).first().click()
    await page.waitForTimeout(8000)
  })
  await shot(page, 'lyrics', async () => {
    await page.getByRole('tab', { name: 'Lyrics' }).or(page.getByRole('button', { name: 'Lyrics', exact: true })).first().click()
  })
  await shot(page, 'player', async () => {
    await page.getByRole('tab', { name: 'Up next' }).or(page.getByRole('button', { name: 'Up next', exact: true })).first().click()
  })
  await context.close()
}

async function phone() {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true })
  await quiet(context)
  const page = await context.newPage()
  await signIn(page)
  await shot(page, 'mobile-home', () => go(page, '/'))
  await shot(page, 'mobile-album', async () => {
    await openAlbum(page, 'Open Hours')
    await page.getByRole('button', { name: 'Play', exact: true }).first().click()
    await page.waitForTimeout(3000)
  })
  await shot(page, 'mobile-player', async () => {
    await page.getByRole('button', { name: 'Open the full player' }).first().click()
    await page.waitForTimeout(1500)
  })
  await context.close()
}

async function signedOut() {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })
  await quiet(context)
  const page = await context.newPage()
  await shot(page, 'login', async () => {
    await page.goto(`${app}/login`)
    await page.locator('#server').fill('https://music.example.com')
    await page.locator('#username').fill('demo')
  })
  await context.close()
}

for (const step of [() => desktop('light'), () => desktop('dark'), phone, signedOut]) {
  try {
    await step()
  } catch (error) {
    log(`step failed: ${String(error).split('\n')[0]}`)
  }
}
await browser.close()
