import { createJavaScriptRegexEngine } from '@shikijs/engine-javascript'
import javascript from '@shikijs/langs-precompiled/javascript'
import typescript from '@shikijs/langs-precompiled/typescript'

export const langs = [...javascript, ...typescript]

// Las demás gramáticas que registra modern-monaco (HTML y CSS dentro de html`` y css``)
// no vienen precompiladas: el motor traduce sus expresiones al vuelo, y `forgiving` se
// salta las que no pueda traducir.
export const engine = createJavaScriptRegexEngine({ forgiving: true })
