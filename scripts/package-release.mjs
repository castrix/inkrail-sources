import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { checkCatalog } from './catalog.mjs'

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', windowsHide: true })
const tag = 'v' + JSON.parse(await readFile('package.json', 'utf8')).version
if (!/^v\d+\.\d+\.\d+$/.test(tag) || (process.env.GITHUB_REF_TYPE === 'tag' && process.env.GITHUB_REF_NAME !== tag)) {
  throw new Error('The release tag must match the package version.')
}
if (git('status', '--porcelain', '--untracked-files=all').length) throw new Error('Package from a clean checkout.')
await import('./check-public.mjs')
const packages = await checkCatalog('repository')
const out = 'work/release'
await mkdir(out, { recursive: true })
const sums = []
async function archive(name, paths) {
  const prefix = name + '-' + tag
  const file = prefix + '.zip'
  git('archive', '--format=zip', '--prefix=' + prefix + '/', '--output=' + out + '/' + file, 'HEAD', '--', ...paths)
  const hash = createHash('sha256').update(await readFile(out + '/' + file)).digest('hex')
  sums.push(hash + '  ' + file)
}

// Keep old package versions in the source tree. Only distribute the signed selection in the catalog ZIP.
await archive('inkrail-catalog', ['index.json', 'publisher-fingerprint.txt', ...packages].map(file => 'repository/' + file))
await archive('inkrail-sources', ['.'])
await writeFile(out + '/SHA256SUMS.txt', sums.join('\n') + '\n')
console.log('Packaged ' + packages.length + ' verified sources for ' + tag)
