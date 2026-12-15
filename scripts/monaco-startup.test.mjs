import { describe, expect, it } from 'vitest'
import coreSource from '/node_modules/modern-monaco/dist/core.mjs?raw'
import editorCoreSource from '/node_modules/modern-monaco/dist/editor-core.mjs?raw'
import { deferLanguageRegistration, skipSentinelStack, sliceModuleEvaluation } from './monaco-startup.mjs'

describe('Monaco startup patches', () => {
  it('registers JavaScript and TypeScript first in the installed modern-monaco', () => {
    const patched = deferLanguageRegistration(coreSource)
    expect(patched).toContain('gojsRegisterLanguages((id) => {')
    expect(patched).not.toContain('allLanguages.forEach(')
  })

  it('lets the browser in between init calls, only at the top level', () => {
    const source = `function init_x() {\n  init_a();\n}\n${'init_a();\n'.repeat(1000)}`
    const sliced = sliceModuleEvaluation(source)
    expect(sliced.match(/await gojsYield\(\)/g)).toHaveLength(125)
    expect(sliced).toContain('function init_x() {\n  init_a();\n}')
    expect(sliced.match(/^init_a\(\);$/gm)).toHaveLength(1000)
  })

  it('creates no error stack while the installed modern-monaco loads', () => {
    const patched = skipSentinelStack(editorCoreSource)
    expect(patched).toContain('this._parseError = Object.create(Error.prototype);')
    // The sentinel is only compared by identity: nothing may start reading it.
    expect(patched.match(/_parseError\b(?!;|\)\))/g)).toEqual(['_parseError'])
  })

  it('fails loudly when modern-monaco changes', () => {
    expect(() => skipSentinelStack('')).toThrow('modern-monaco changed')
    expect(() => deferLanguageRegistration('')).toThrow('modern-monaco changed')
    expect(() => sliceModuleEvaluation('init_a();')).toThrow('modern-monaco changed')
  })
})
