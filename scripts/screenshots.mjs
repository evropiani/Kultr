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

/** Every page load is a start of Kultr, with its start screen. */
async function open(page, path) {
  await page.goto(`${app}${path}`)
  await page.locator('.start__go').click()
  await page.locator('.start').waitFor({ state: 'detached' })
}

async function signIn(page) {
  await open(page, '/login')
  // One question at a time; the welcome at the end goes by itself.
  await page.locator('#server').fill(server)
  await page.keyboard.press('Enter')
  await page.locator('.step[data-open=true] #username').fill('demo')
  await page.keyboard.press('Enter')
  await page.locator('.step[data-open=true] #password').fill('demo')
  await button(page, 'Advanced options').click()
  await page.locator('#label').fill('Living room')
  await page.keyboard.press('Enter')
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
    await dismissToasts(page)
    await page.screenshot({ path: join(out, `${name}.png`) })
    log(`ok ${name}`)
  } catch (error) {
    log(`failed ${name}: ${String(error).split('\n')[0]}`)
    await page.screenshot({ path: join(out, `${name}-failed.png`) }).catch(() => {})
  }
}

async function go(page, path) {
  await open(page, path)
  await page.waitForLoadState('networkidle').catch(() => {})
  await skipTour(page)
}

async function openAlbum(page, title) {
  await go(page, '/albums')
  await page.getByText(title, { exact: true }).first().click()
  await page.waitForTimeout(800)
}

const button = (page, name) => page.getByRole('button', { name, exact: true }).first()

async function dismissToasts(page) {
  for (const close of await page.getByRole('button', { name: 'Dismiss', exact: true }).all()) {
    await close.click().catch(() => {})
  }
}

// InjeKt's analysis of every track, so stations and the planner have
// something to pick from. Done when "Analyse missing" is back.
async function analyse(page) {
  try {
    await go(page, '/sync')
    await button(page, 'Analyse missing').click()
    await page.waitForTimeout(3000)
    await button(page, 'Analyse missing').waitFor({ timeout: 600_000 })
    log('analysis done')
  } catch (error) {
    log(`analysis failed: ${String(error).split('\n')[0]}`)
  }
}

// A crate filled by hand with two albums.
async function makeCrate(page) {
  try {
    await openAlbum(page, 'Paper Suns')
    await button(page, 'Crate').click()
    await page.getByPlaceholder('New crate…').fill('Late night')
    await button(page, 'Make').click()
    await page.waitForTimeout(500)
    await page.keyboard.press('Escape')
    await openAlbum(page, 'Northern Glass')
    await button(page, 'Crate').click()
    await page.getByRole('dialog').getByText('Late night', { exact: true }).first().click()
    await page.waitForTimeout(500)
    await page.keyboard.press('Escape')
  } catch (error) {
    log(`crate failed: ${String(error).split('\n')[0]}`)
  }
}

async function desktop(scheme) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme: scheme })
  await quiet(context)
  const page = await context.newPage()
  await signIn(page)

  if (scheme === 'dark') {
    await openAlbum(page, 'Quartz').catch(() => {})
    await button(page, 'Play').click().catch(() => {})
    await page.waitForTimeout(3000)
    await button(page, 'Pause').click().catch(() => {})
    await shot(page, 'dark-home', () => go(page, '/'))
    await shot(page, 'dark-albums', () => go(page, '/albums'))
    return context.close()
  }

  await analyse(page)
  await makeCrate(page)
  // A station playing, then paused, so the player bar has a track in it.
  await shot(page, 'stations', async () => {
    await go(page, '/stations')
    await button(page, 'Play Night Drive').click()
    await page.waitForTimeout(4000)
  })
  await button(page, 'Pause').click().catch(() => log('no pause button'))
  await shot(page, 'home', () => go(page, '/'))
  await shot(page, 'albums', () => go(page, '/albums'))
  await shot(page, 'artists', () => go(page, '/artists'))
  await shot(page, 'songs', () => go(page, '/songs'))
  await shot(page, 'playlists', () => go(page, '/playlists'))
  await shot(page, 'planner', async () => {
    await go(page, '/planner')
    await button(page, 'Plan the set').click()
    await page.waitForTimeout(2500)
  })
  await shot(page, 'crate', async () => {
    await go(page, '/crates')
    await page.getByText('Late night', { exact: true }).first().click()
    await page.waitForTimeout(800)
  })
  await shot(page, 'studio', () => go(page, '/studio'))
  await shot(page, 'settings', async () => {
    await go(page, '/settings')
    await page.getByText('Appearance', { exact: true }).first().click()
  })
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
    await open(page, '/login')
    await page.route('https://music.example.com/**', (route) =>
      route.fulfill({ json: { 'subsonic-response': { status: 'failed', version: '1.16.1', type: 'navidrome', serverVersion: '0.58.0', error: { code: 10 } } }, headers: { 'Access-Control-Allow-Origin': '*' } }),
    )
    await page.locator('#server').fill('music.example.com')
    await page.keyboard.press('Enter')
    await page.locator('.step[data-open=true] #username').fill('demo')
    await page.keyboard.press('Enter')
    await page.locator('.step[data-open=true] #password').fill('demopass')
    await page.waitForTimeout(2500)
    await dismissToasts(page)
    await page.mouse.click(5, 5)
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
