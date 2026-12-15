// Build-time HTML work for the two documents of the site:
// - index.html (landing): its stylesheet is inlined, so the first paint needs no
//   other request.
// - app/index.html (playground): the chunks it always needs are preloaded, so
//   the browser downloads them in parallel instead of discovering them one by one.

import { appendFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const RAW_BLOCKS = /<(pre|script|style|textarea)\b[^>]*>[\s\S]*?<\/\1>/g

/** Drops comments and indentation. <pre>, scripts and styles are left as they are. */
export function minifyHtml(html) {
  const blocks = []
  return html
    .replace(RAW_BLOCKS, (block) => `\0${blocks.push(block) - 1}\0`)
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\s*\n\s*/g, '\n')
    .replace(/\0(\d+)\0/g, (_, index) => blocks[Number(index)])
    .trim()
}

/** Replaces every stylesheet <link> with its contents and drops the files from the bundle. */
export function inlineStylesheets(html, bundle) {
  return html.replace(/<link\b[^>]*\brel="stylesheet"[^>]*>/g, (tag) => {
    const fileName = tag.match(/\bhref="\/([^"]+)"/)?.[1]
    const asset = fileName && bundle[fileName]
    if (asset?.type !== 'asset') throw new Error(`Cannot inline ${tag}: it is not part of the bundle.`)
    delete bundle[fileName]
    return `<style>${String(asset.source).trim()}</style>`
  })
}

/** File name of the chunk built from `modulePath`, followed by its static imports. */
export function collectChunkFiles(bundle, modulePath) {
  const entry = Object.values(bundle).find((item) => item.type === 'chunk' && item.facadeModuleId?.endsWith(modulePath))
  if (!entry) throw new Error(`No chunk was built from ${modulePath}.`)
  const files = new Set()
  const visit = (fileName) => {
    if (files.has(fileName)) return
    files.add(fileName)
    for (const imported of bundle[fileName]?.imports ?? []) visit(imported)
  }
  visit(entry.fileName)
  return [...files]
}

/** Preloads the highlighting engine that src/highlighter.ts is going to pick. */
function highlighterPreload(bundle) {
  const wasm = Object.keys(bundle).find((file) => /\/onig-[^/]+\.wasm$/.test(file))
  if (!wasm) throw new Error('The syntax highlighting engine (onig.wasm) is missing from the bundle.')
  const [native] = collectChunkFiles(bundle, '/src/highlighter-native.ts')
  const [grammars] = collectChunkFiles(bundle, 'virtual:monaco-script-grammars')
  return `<script>
(function () {
  function preload(rel, href) {
    var link = document.createElement('link')
    link.rel = rel
    if (rel === 'preload') link.as = 'fetch'
    link.crossOrigin = ''
    link.href = href
    document.head.appendChild(link)
  }
  if ('userAgentData' in navigator) return preload('modulepreload', '/${native}')
  preload('modulepreload', '/${grammars}')
  preload('preload', '/${wasm}')
})()
</script>`
}

// Names in these folders change with the contents. Fonts are the exception: rename
// them by hand when they change.
const IMMUTABLE_FOLDERS = ['assets', 'modern-monaco', 'fonts']
const MAX_HEADER_RULES = 100 // Cloudflare ignores the rest.

/**
 * One `_headers` rule per file. A wildcard would be shorter, but Cloudflare also
 * applies it to missing files, and browsers would remember that 404 for a year.
 */
export function immutableHeaders(files) {
  return files
    .map((file) => `/${file}\n  Cache-Control: public, max-age=31536000, immutable\n`)
    .join('')
}

function writeImmutableHeaders(outDir) {
  const files = IMMUTABLE_FOLDERS.flatMap((folder) =>
    readdirSync(join(outDir, folder), { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name).slice(outDir.length + 1).replaceAll('\\', '/')),
  ).sort()
  if (files.length > MAX_HEADER_RULES - 10) {
    throw new Error(`${files.length} files need a _headers rule and Cloudflare reads ${MAX_HEADER_RULES}.`)
  }
  appendFileSync(join(outDir, '_headers'), `\n${immutableHeaders(files)}`)
}

/**
 * @param {object} options
 * @param {string} options.version App version, available in the HTML as %APP_VERSION%.
 * @param {() => string} options.editorCoreUrl Public URL of Monaco's core module.
 */
export function siteHtml({ version, editorCoreUrl }) {
  let isBuild = false
  return [
    {
      name: 'site-html-version',
      transformIndexHtml: { order: 'pre', handler: (html) => html.replaceAll('%APP_VERSION%', version) },
    },
    {
      name: 'site-html',
      configResolved(config) {
        isBuild = config.command === 'build'
      },
      // Cloudflare redirects /app to /app/; do the same locally.
      configureServer: redirectApp,
      configurePreviewServer: redirectApp,
      writeBundle: ({ dir }) => writeImmutableHeaders(dir),
      transformIndexHtml: {
        order: 'post',
        handler(html, { path, bundle }) {
          if (!isBuild || !bundle) return html
          if (path === '/index.html') return minifyHtml(inlineStylesheets(html, bundle))
          if (path !== '/app/index.html') return minifyHtml(html)

          const modules = [...collectChunkFiles(bundle, '/src/main.ts').map((file) => `/${file}`), editorCoreUrl()]
          const tags = modules
            .filter((url) => !html.includes(`href="${url}"`) && !html.includes(`src="${url}"`))
            .map((url) => `<link rel="modulepreload" crossorigin href="${url}">`)
          tags.push(highlighterPreload(bundle))
          return minifyHtml(html.replace('</head>', () => `${tags.join('\n')}\n</head>`))
        },
      },
    },
  ]
}

function redirectApp(server) {
  server.middlewares.use((request, response, next) => {
    const [pathname, search] = (request.url ?? '').split('?', 2)
    if (pathname !== '/app') return next()
    response.statusCode = 307
    response.setHeader('Location', `/app/${search ? `?${search}` : ''}`)
    response.end()
  })
}
