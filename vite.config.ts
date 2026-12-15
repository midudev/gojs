import { defineConfig, type Plugin } from 'vite'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildSync, transformSync } from 'esbuild'
import ts from 'typescript'
import { patchLanguageSetup, patchLanguageWorker, replaceOnce } from './scripts/monaco-language-mode.mjs'
import { deferLanguageRegistration, skipSentinelStack, sliceModuleEvaluation } from './scripts/monaco-startup.mjs'
import { siteHtml } from './scripts/vite-html.mjs'
import { nodeTypes } from './scripts/vite-node-types.mjs'

// El worker LSP de modern-monaco hace `import ts from "typescript"` y llama a
// `createLanguageService`. TypeScript 7+ es nativo y ya no exporta esa API, así
// que el widget de sugerencias se queda en "Loading..." para siempre.
if (typeof ts.createLanguageService !== 'function') {
  throw new Error(
    `TypeScript ${ts.version} does not provide createLanguageService. Pin typescript to 6.x so Monaco autocomplete can load.`,
  )
}

const MODERN_MONACO_DIST = dirname(fileURLToPath(import.meta.resolve('modern-monaco')))
const MODERN_MONACO_INDEX_PATH = join(MODERN_MONACO_DIST, 'index.mjs')
const MODERN_MONACO_CORE_PATH = join(MODERN_MONACO_DIST, 'core.mjs')
const MODERN_MONACO_WASM_PATH = join(MODERN_MONACO_DIST, 'shiki-wasm.mjs')
// The JavaScript and TypeScript grammars of modern-monaco, as a module of their own:
// only the browsers that highlight with Oniguruma need them (see src/highlighter.ts).
const SCRIPT_GRAMMARS_ID = 'virtual:monaco-script-grammars'
const GRAMMAR_COMMENT = '// node_modules/tm-grammars/grammars/'
const MODERN_MONACO_FILES = [
  'cache.mjs',
  'editor-core.mjs',
  'editor-worker-main.mjs',
  'editor-worker.mjs',
  'util.mjs',
  'lsp/client.mjs',
  'lsp/index.mjs',
  'lsp/typescript/setup.mjs',
  'lsp/typescript/worker.mjs',
] as const

const TYPESCRIPT_WORKER_PATH = 'lsp/typescript/worker.mjs'
const TYPESCRIPT_WORKER_SOURCE = buildSync({
  stdin: {
    contents: patchLanguageWorker(readFileSync(join(MODERN_MONACO_DIST, TYPESCRIPT_WORKER_PATH), 'utf8')),
    resolveDir: join(MODERN_MONACO_DIST, 'lsp/typescript'),
    sourcefile: 'worker.mjs',
    loader: 'js',
  },
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  write: false,
}).outputFiles[0].contents

type ModernMonacoFile = (typeof MODERN_MONACO_FILES)[number]

function readModernMonacoAsset(relativePath: ModernMonacoFile): string {
  if (relativePath === TYPESCRIPT_WORKER_PATH) return TYPESCRIPT_WORKER_SOURCE
  const source = readFileSync(join(MODERN_MONACO_DIST, relativePath), 'utf8')
  if (relativePath === 'lsp/typescript/setup.mjs') return patchLanguageSetup(source)
  if (relativePath === 'editor-core.mjs') return sliceModuleEvaluation(skipSentinelStack(source))
  return source
}

// Production copies of those files. modern-monaco ships them unminified (8 MB for
// the editor alone), and they live in a folder named after their contents so
// browsers can cache them forever.
function buildModernMonacoAssets() {
  const files = MODERN_MONACO_FILES.map((relativePath) => {
    const source = readModernMonacoAsset(relativePath)
    const isMinified = relativePath === TYPESCRIPT_WORKER_PATH
    return {
      relativePath,
      source: isMinified ? source : transformSync(source, { minify: true, format: 'esm', target: 'esnext' }).code,
    }
  })
  const hash = createHash('sha256')
  for (const { relativePath, source } of files) hash.update(relativePath).update(source)
  return { files, baseUrl: `/modern-monaco/${hash.digest('hex').slice(0, 10)}/` }
}

function modernMonacoAssets(): Plugin & { api: { editorCoreUrl: () => string } } {
  let assets: ReturnType<typeof buildModernMonacoAssets> = { files: [], baseUrl: '/modern-monaco/dev/' }

  return {
    name: 'modern-monaco-assets',
    api: { editorCoreUrl: () => `${assets.baseUrl}editor-core.mjs` },
    configResolved(config) {
      if (config.command === 'build') assets = buildModernMonacoAssets()
    },
    resolveId: (id) => (id === SCRIPT_GRAMMARS_ID ? `\0${id}` : null),
    load(id) {
      if (id === `\0${SCRIPT_GRAMMARS_ID}`) {
        const source = readFileSync(MODERN_MONACO_INDEX_PATH, 'utf8')
        const start = source.indexOf(`${GRAMMAR_COMMENT}javascript.json`)
        const end = source.indexOf(`${GRAMMAR_COMMENT}jsx.json`)
        if (start === -1 || end < start) throw new Error('modern-monaco changed: script grammars not found.')
        return `${source.slice(start, end)}\nexport default [javascript_default, typescript_default]`
      }
      const path = id.split('?', 1)[0]

      // modern-monaco loads the editor and the language services from esm.sh
      // unless told otherwise. Point it to the copies served by GoJS.
      if (path === MODERN_MONACO_CORE_PATH) {
        let source = deferLanguageRegistration(readFileSync(path, 'utf8'))
        for (const [name, original, file] of [
          ['editorCoreModuleUrl', '`${cdnUrl}/es2022/editor-core.mjs`', 'editor-core.mjs'],
          ['lspModuleUrl', '`${cdnUrl}/es2022/lsp.mjs`', 'lsp/index.mjs'],
        ]) {
          const url = JSON.stringify(`${assets.baseUrl}${file}`)
          source = replaceOnce(source, `let ${name} = ${original};`, `let ${name} = ${url};`, `core.mjs ${name}`)
        }
        return source
      }

      // The highlighting engine is inlined as base64. As a file it is 30% smaller,
      // compiles while it downloads and keeps 600 KB of text out of the main chunk.
      if (path === MODERN_MONACO_WASM_PATH) {
        return `import wasmUrl from ${JSON.stringify(`${join(MODERN_MONACO_DIST, 'onig.wasm')}?url`)}
export async function getWasmInstance(imports) {
  const response = await fetch(wasmUrl)
  // Streaming needs the right MIME type, and webviews may not support it on tauri://.
  const canStream = location.protocol !== 'tauri:' && response.headers.get('content-type') === 'application/wasm'
  const { instance } = canStream
    ? await WebAssembly.instantiateStreaming(response, imports)
    : await WebAssembly.instantiate(await response.arrayBuffer(), imports)
  return instance.exports
}`
      }

      if (path !== MODERN_MONACO_INDEX_PATH) return null
      // GoJS maps jsx -> javascript and tsx -> typescript, so the 450 KB of
      // standalone jsx/tsx TextMate grammars in modern-monaco are never used. The
      // JavaScript and TypeScript ones are loaded by src/highlighter.ts.
      return readFileSync(MODERN_MONACO_INDEX_PATH, 'utf8')
        .replace(
          /\/\/ node_modules\/tm-grammars\/grammars\/javascript\.json[\s\S]*?(?=\/\/ node_modules\/tm-grammars\/grammars\/json\.json)/,
          '',
        )
        .replace(/\b(?:javascript|typescript|jsx|tsx)_default,\s*/g, '')
    },
    configureServer(server) {
      server.middlewares.use(
        (
          request: { url?: string },
          response: { statusCode: number; setHeader(name: string, value: string): void; end(body?: unknown): void },
          next: () => void,
        ) => {
          const prefix = assets.baseUrl
          const url = request.url?.split('?', 1)[0]
          if (!url?.startsWith(prefix)) return next()

          const relativePath = decodeURIComponent(url.slice(prefix.length))
          if (!MODERN_MONACO_FILES.includes(relativePath as ModernMonacoFile)) {
            response.statusCode = 404
            response.end()
            return
          }

          response.setHeader('Content-Type', 'text/javascript; charset=utf-8')
          response.end(readModernMonacoAsset(relativePath as ModernMonacoFile))
        },
      )
    },
    generateBundle() {
      for (const { relativePath, source } of assets.files) {
        this.emitFile({ type: 'asset', fileName: `${assets.baseUrl.slice(1)}${relativePath}`, source })
      }
    },
  }
}

const ROOT = dirname(fileURLToPath(import.meta.url))
const { version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
const monacoAssets = modernMonacoAssets()

export default defineConfig({
  // Two documents: the landing (/) and the playground (/app/). Unknown URLs are a
  // 404, like in production.
  appType: 'mpa',
  server: {
    host: '127.0.0.1',
    port: 5555,
    strictPort: true,
    open: true,
  },
  build: {
    target: 'esnext',
    minify: 'esbuild',
    // Safari 17+, Chrome and Firefox support modulepreload. Older browsers only
    // lose the head start.
    modulePreload: { polyfill: false },
    rolldownOptions: {
      input: ['index.html', 'app/index.html', '404.html'].map((file) => join(ROOT, file)),
    },
  },
  worker: {
    // Emitir los workers como módulos ES (type: 'module'). Necesario para que el
    // executor-worker pueda hacer `import()` dinámico de módulos ESM cross-origin
    // (esm.sh) dentro de WKWebView (Tauri): un worker clásico lo rechaza con
    // "Cross-origin script load denied by Cross-Origin Resource Sharing policy".
    format: 'es',
  },
  optimizeDeps: {
    // modern-monaco crea sus workers con URLs relativas a sus propios módulos.
    // El prebundle de Vite mueve el módulo principal, pero no worker.mjs, dejando
    // el LSP de TypeScript esperando para siempre con "Loading..." en sugerencias.
    exclude: ['modern-monaco'],
  },
  plugins: [monacoAssets, nodeTypes(ROOT), siteHtml({ version, editorCoreUrl: monacoAssets.api.editorCoreUrl }), react(), tailwindcss()],
})
