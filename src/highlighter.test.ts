// @ts-expect-error modern-monaco does not publish types for this module.
import { initShiki, setDefaultWasmLoader } from '/node_modules/modern-monaco/dist/shiki.mjs'
// @ts-expect-error Same here.
import { getWasmInstance } from '/node_modules/modern-monaco/dist/shiki-wasm.mjs'
import monacoIndex from '/node_modules/modern-monaco/dist/index.mjs?raw'
import dracula from 'tm-themes/themes/dracula.json'
import { expect, it } from 'vitest'
import aiAutocomplete from './ai-autocomplete.ts?raw'
import consts from './consts.ts?raw'
import bracketTokens from './bracket-tokens.test.ts?raw'
import main from './main.ts?raw'
import { INITIAL_CODE } from './consts'
import { engine, langs } from './highlighter-native'

// The grammars of modern-monaco that the rest of the browsers use.
const comment = '// node_modules/tm-grammars/grammars/'
const source = monacoIndex.slice(monacoIndex.indexOf(`${comment}javascript.json`), monacoIndex.indexOf(`${comment}jsx.json`))
const monacoLangs = new Function(`${source}\nreturn [javascript_default, typescript_default]`)()

const TRICKY = `const re = /a[/\\]]+(?<x>b)/giu.test(s) ? a / b / c : \`x \${ { a: \`y \${1}\` }.a } z\`
abstract class Foo<T extends { a?: string } = {}> implements Bar { #x = 1; static { this.#y() } get z(): T { return <any>this } }
type A<T> = T extends (infer U)[] ? \`\${string & U}-x\` : never // comment ( [ {
label: for await (const { a, ...b } of c?.d ?? []) { if (!a) continue label }
/** @param {string} a {@link https://example.com} */ async function* gen(a, b = 0xff_ffn) { yield* a }
export default satisfies; enum E { A = 1 << 2 } declare module 'x' { export = y } let v = <T,>(x: T) => x;
@dec() class D { constructor(private readonly a: number, b!: string) { super(...args) } }
const el = html\`<p class="\${c}">\${t}</p>\`; const str = "\\u{1F600} \\n"; 'unclosed
`

it.each(['typescript', 'javascript'])('highlights %s exactly like Oniguruma', async (lang) => {
  setDefaultWasmLoader(getWasmInstance)
  const native = await initShiki({ langs, engine, defaultTheme: dracula })
  const oniguruma = await initShiki({ langs: monacoLangs, defaultTheme: dracula })
  for (const code of [INITIAL_CODE, TRICKY, consts, aiAutocomplete, bracketTokens, main.slice(0, 120_000)]) {
    const options = { lang, theme: 'dracula' }
    const [actual, expected] = [native, oniguruma].map((highlighter) => highlighter.codeToTokensBase(code, options))
    expect(new Set(expected.flat().map((token: { color: string }) => token.color)).size).toBeGreaterThan(4)
    const different = expected.flatMap((line: unknown, index: number) =>
      JSON.stringify(line) === JSON.stringify(actual[index]) ? [] : [code.split('\n')[index]],
    )
    expect(different).toEqual([])
  }
}, 60_000)
