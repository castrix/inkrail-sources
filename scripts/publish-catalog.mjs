import { copyFile, readFile } from 'node:fs/promises'
import { checkCatalog } from './catalog.mjs'

// Local staging only. Check every file before updating any released artifact.
const files = await checkCatalog('dist/public')
for (const file of files) {
  const prior = await readFile(`repository/${file}`).catch(error => {
    if (error.code !== 'ENOENT') throw error
    return null
  })
  if (prior && !prior.equals(await readFile(`dist/public/${file}`))) {
    throw new Error(`Released version changed: ${file}. Bump the package version.`)
  }
}
for (const file of [...files, 'index.json']) await copyFile(`dist/public/${file}`, `repository/${file}`)
console.log(`Prepared ${files.length} public packages locally.`)
