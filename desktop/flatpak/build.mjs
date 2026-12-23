// Builds the Flatpak from the packaged app in release/flatpak/linux-unpacked
// (`npm run dist:flatpak` makes both) into an unsigned repository,
// release/flatpak/repo. publish.sh signs it and lays it out for the website.
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..', '..')
const out = join(here, '..', 'release', 'flatpak')
const source = join(out, 'source')

const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const heading = readFileSync(join(root, 'CHANGELOG.md'), 'utf8')
  .split('\n')
  .find((line) => line.startsWith(`## ${version} `))
const date = /\d{4}-\d{2}-\d{2}/.exec(heading ?? '')?.[0]
if (!date) {
  console.error(`CHANGELOG.md has no "## ${version} — <date>".`)
  process.exit(1)
}

rmSync(source, { recursive: true, force: true })
mkdirSync(source, { recursive: true })
cpSync(join(out, 'linux-unpacked'), join(source, 'app'), { recursive: true })
for (const name of ['kultr', 'com.evropiani.Kultr.desktop']) cpSync(join(here, name), join(source, name))
cpSync(join(here, '..', 'build', 'icon.png'), join(source, 'icon.png'))
cpSync(join(root, 'LICENSE'), join(source, 'LICENSE'))
const info = 'com.evropiani.Kultr.metainfo.xml'
writeFileSync(join(source, info), readFileSync(join(here, info), 'utf8').replaceAll('@VERSION@', version).replaceAll('@DATE@', date))
cpSync(join(here, 'com.evropiani.Kultr.yml'), join(out, 'com.evropiani.Kultr.yml'))

const run = (command, ...args) => execFileSync(command, args, { cwd: out, stdio: 'inherit' })
rmSync(join(out, 'repo'), { recursive: true, force: true })
run('flatpak', 'remote-add', '--user', '--if-not-exists', 'flathub', 'https://dl.flathub.org/repo/flathub.flatpakrepo')
run(
  'flatpak-builder',
  '--user',
  '--install-deps-from=flathub',
  '--force-clean',
  '--disable-rofiles-fuse',
  '--state-dir=state',
  '--repo=repo',
  'build',
  'com.evropiani.Kultr.yml',
)
