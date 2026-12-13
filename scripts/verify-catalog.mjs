import { checkCatalog } from './catalog.mjs'

const files = await checkCatalog('repository')
console.log(`Verified the publisher, signature, manifests, URLs and SHA-256 of ${files.length} source packages.`)
