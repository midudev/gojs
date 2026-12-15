// Serves the @types/node declarations as one JSON file. As JavaScript modules, the
// browser has to compile 2.6 MB of code just to get their text.

import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

const VIRTUAL_ID = 'virtual:node-types-url'
const DEV_URL = '/@node-types.json'

function readNodeTypes(directory) {
  const files = readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.d.ts'))
    .map((entry) => join(entry.parentPath, entry.name))
    .sort()
  return JSON.stringify(
    Object.fromEntries(files.map((file) => [relative(directory, file).replaceAll('\\', '/'), readFileSync(file, 'utf8')])),
  )
}

export function nodeTypes(root) {
  const directory = join(root, 'node_modules/@types/node')
  let isBuild = false
  return {
    name: 'node-types',
    configResolved(config) {
      isBuild = config.command === 'build'
    },
    resolveId: (id) => (id === VIRTUAL_ID ? `\0${id}` : null),
    load(id) {
      if (id !== `\0${VIRTUAL_ID}`) return null
      if (!isBuild) return `export default ${JSON.stringify(DEV_URL)}`
      const asset = this.emitFile({ type: 'asset', name: 'node-types.json', source: readNodeTypes(directory) })
      return `export default import.meta.ROLLUP_FILE_URL_${asset}`
    },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        if (request.url !== DEV_URL) return next()
        response.setHeader('Content-Type', 'application/json')
        response.end(readNodeTypes(directory))
      })
    },
  }
}
