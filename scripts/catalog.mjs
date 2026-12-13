import assert from 'node:assert/strict'
import { createHash, createPublicKey, verify } from 'node:crypto'
import { readFile } from 'node:fs/promises'

const releaseBase = 'https://raw.githubusercontent.com/castrix/inkrail-sources/main/repository/'
const json = async path => JSON.parse(await readFile(path, 'utf8'))
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')

// The already trusted fingerprint is an input. Preparing a catalog must never replace it.
export async function checkCatalog(directory) {
  const expected = (await readFile('repository/publisher-fingerprint.txt', 'utf8')).trim()
  const { publicKey, payload, signature } = await json(`${directory}/index.json`)
  const publisher = createPublicKey(publicKey)
  assert.equal(publisher.asymmetricKeyType, 'ed25519')
  assert.equal(sha256(publisher.export({ type: 'spki', format: 'der' })), expected, 'Unexpected publisher')
  const bytes = Buffer.from(payload, 'base64')
  assert(verify(null, bytes, publisher, Buffer.from(signature, 'base64')), 'Invalid catalog signature')
  const { name, packages } = JSON.parse(bytes.toString('utf8'))
  const allowed = await json('public-packages.json')
  assert.equal(name, 'Inkrail sources')
  assert.equal(new Set(allowed).size, allowed.length)
  assert.deepEqual(packages.map(p => p.manifest.id).sort(), [...allowed].sort(), 'Catalog must contain only public sources')
  const files = []
  for (const release of packages) {
    const { id, version } = release.manifest
    assert.match(id, /^[a-z][a-z0-9-]+$/)
    assert.match(version, /^\d+\.\d+\.\d+$/)
    const file = `${id}-${version}.inkrail.json`
    assert.equal(release.url, releaseBase + file)
    assert.deepEqual(release.manifest, await json(`packages/${id}/manifest.json`), `Rebuild ${file} after changing the manifest`)
    const contents = await readFile(`${directory}/${file}`)
    assert.equal(sha256(contents), release.sha256, `Checksum mismatch for ${file}`)
    const bundle = JSON.parse(contents)
    assert.deepEqual(bundle.manifest, release.manifest)
    assert.deepEqual(Object.keys(bundle.files), ['index.mjs'])
    assert(bundle.files['index.mjs'].trim().length > 0)
    files.push(file)
  }
  return files
}
