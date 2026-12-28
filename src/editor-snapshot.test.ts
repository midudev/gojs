import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { INITIAL_CODE } from './consts'
import { EDITOR_SNAPSHOT_KEY, removeEditorSnapshot, renderEditorSnapshot, type EditorSnapshot } from './editor-snapshot'
import { DEFAULT_EDITOR_SNAPSHOT } from './editor-snapshot.generated'

const KEYS = ['xjs.tabs', 'xjs.activeTabId', 'xjs-settings', EDITOR_SNAPSHOT_KEY]

function saveTab(content: string, extra = {}) {
  localStorage.setItem('xjs.tabs', JSON.stringify([{ id: 'one', content, ...extra }]))
}

function saveSnapshot(changes: Partial<EditorSnapshot>) {
  const snapshot: EditorSnapshot = {
    ...DEFAULT_EDITOR_SNAPSHOT,
    source: 'const a = 1',
    styles: ['color:rgb(1, 2, 3)'],
    lines: [{ tokens: [['const a = 1', 0]] }],
    ...changes,
  }
  localStorage.setItem(EDITOR_SNAPSHOT_KEY, JSON.stringify(snapshot))
}

const shownCode = () => document.querySelector('.editor-snapshot__code')?.textContent
const shownTabs = () => [...document.querySelectorAll('.tab-name')].map((tab) => tab.textContent)

beforeEach(() => {
  for (const key of KEYS) localStorage.removeItem(key)
  document.body.innerHTML = '<div class="tabs-container"></div><div id="editor"></div>'
})
afterEach(() => {
  for (const key of KEYS) localStorage.removeItem(key)
  document.body.innerHTML = ''
})

describe('default editor snapshot', () => {
  it('matches the example code (if not, run `bun run snapshot:editor`)', () => {
    expect(DEFAULT_EDITOR_SNAPSHOT.source).toBe(INITIAL_CODE)
    const text = DEFAULT_EDITOR_SNAPSHOT.lines.map(({ tokens }) => tokens.map(([part]) => part).join('')).join('\n')
    expect(text).toBe(INITIAL_CODE)
  })
})

describe('renderEditorSnapshot', () => {
  it('shows the example code on the first visit', () => {
    renderEditorSnapshot()
    expect(shownCode()).toContain("console.log('Hello from GoJS!');")
    expect(shownTabs()).toEqual(['Welcome to GoJS! ⚡'])
    removeEditorSnapshot()
    expect(shownCode()).toBeUndefined()
  })

  it('shows the saved code with its colors', () => {
    saveTab('const a = 1')
    saveSnapshot({})
    renderEditorSnapshot()
    expect(shownCode()).toBe('const a = 1')
    expect(document.querySelector<HTMLElement>('.editor-snapshot__code span')?.style.color).toBe('rgb(1, 2, 3)')
  })

  it('treats the saved code as text, never as HTML', () => {
    const code = '<img src=x onerror=alert(1)>'
    saveTab(code)
    saveSnapshot({ source: code, lines: [{ tokens: [[code, 0]] }] })
    renderEditorSnapshot()
    expect(shownCode()).toBe(code)
    expect(document.querySelector('img')).toBeNull()
  })

  it.each([
    ['the code changed', () => saveTab('const b = 2')],
    ['lines were added to a short file', () => saveTab('const a = 1\nconst b = 2')],
    ['the settings changed', () => localStorage.setItem('xjs-settings', '{"fontSize":20}')],
    ['it is not valid', () => localStorage.setItem(EDITOR_SNAPSHOT_KEY, '{oops')],
  ])('is not shown when %s', (_, change) => {
    saveTab('const a = 1')
    saveSnapshot({})
    change()
    renderEditorSnapshot()
    expect(shownCode()).toBeUndefined()
  })

  it('shows the saved tabs even without a snapshot', () => {
    saveTab('// fizzbuzz', { name: undefined })
    renderEditorSnapshot()
    expect(shownTabs()).toEqual(['fizzbuzz'])
    expect(shownCode()).toBeUndefined()
  })
})
