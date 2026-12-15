// Copia estática y ya coloreada del editor. app-shell.ts la pinta en el primer
// frame, en el sitio exacto donde Monaco dibujará después, y main.ts la retira
// cuando el editor real está listo. Se guarda al salir (capture-editor-snapshot.ts);
// en la primera visita se usa la del código de ejemplo.
import { DEFAULT_EDITOR_SNAPSHOT } from './editor-snapshot.generated'
import { createAddTabButton, createTabElement, createTabList, tabTitle } from './tab-element'

export type EditorSnapshot = {
  /** Ajustes en crudo con los que se capturó: si cambian, la copia no vale. */
  settings: string | null
  /** Código de las líneas capturadas, y si son todas las del fichero. */
  source: string
  isWhole: boolean
  fontFamily: string
  fontSize: number
  lineHeight: number
  ligatures: string
  paddingTop: number
  /** Ancho de un dígito y hueco entre los números y el código. */
  digitWidth: number
  gutterGap: number
  lineNumbers: boolean
  lineCount: number
  numberColor: string
  activeNumberColor: string
  currentLineBorder: string
  currentLineBackground: string
  guideColor: string
  /** Ancho de un nivel de sangría. */
  indentWidth: number
  /** Declaraciones CSS de cada estilo de token. */
  styles: string[]
  /** Por línea: guías de sangría y tokens como pares [texto, estilo]. */
  lines: { guides?: number; tokens: [string, number][] }[]
}

export const EDITOR_SNAPSHOT_KEY = 'gojs.editor-snapshot.v1'
const MOBILE_MEDIA_QUERY = '(max-width: 767.98px)'

type SavedTab = { id: string; name?: string; content: string; language?: string }

function readSavedTabs(): { tabs: SavedTab[]; active: SavedTab } | null {
  const tabs = JSON.parse(localStorage.getItem('xjs.tabs') || 'null') as SavedTab[] | null
  if (!Array.isArray(tabs) || tabs.length === 0) return null
  const activeId = localStorage.getItem('xjs.activeTabId')
  return { tabs, active: tabs.find((tab) => tab.id === activeId) ?? tabs[0]! }
}

function findSnapshot(code: string | undefined): EditorSnapshot | null {
  const settings = localStorage.getItem('xjs-settings')
  if (code === undefined) return settings === null ? DEFAULT_EDITOR_SNAPSHOT : null
  const saved = JSON.parse(localStorage.getItem(EDITOR_SNAPSHOT_KEY) || 'null') as EditorSnapshot | null
  if (!saved || saved.settings !== settings) return null
  return (saved.isWhole ? code === saved.source : code.startsWith(saved.source)) ? saved : null
}

function renderTabs(container: Element, tabs: SavedTab[], active: SavedTab): void {
  const list = createTabList()
  for (const tab of tabs) {
    const language = tab.language === 'javascript' ? 'javascript' : 'typescript'
    list.append(createTabElement(tabTitle(tab.name, tab.content), language, tab === active).tabEl)
  }
  const addButton = createAddTabButton()
  // Aún no hay código detrás: tabs.ts las sustituye por las de verdad.
  list.inert = true
  addButton.inert = true
  container.replaceChildren(list, addButton)
}

function createSnapshotElement(snapshot: EditorSnapshot): HTMLElement {
  const root = document.createElement('div')
  root.className = 'editor-snapshot'
  root.setAttribute('aria-hidden', 'true')
  root.style.fontFamily = snapshot.fontFamily
  root.style.fontSize = `${snapshot.fontSize}px`
  root.style.lineHeight = `${snapshot.lineHeight}px`
  root.style.fontFeatureSettings = snapshot.ligatures
  root.style.paddingTop = `${snapshot.paddingTop}px`

  // Mismo cálculo que Monaco con los `lineNumbersMinChars` de arranque.
  const minChars = window.matchMedia(MOBILE_MEDIA_QUERY).matches ? 2 : 5
  const digits = Math.max(minChars, String(snapshot.lineCount).length)
  const numbersWidth = snapshot.lineNumbers ? Math.round(digits * snapshot.digitWidth) : 0

  const numbers = document.createElement('div')
  numbers.className = 'editor-snapshot__numbers'
  numbers.style.width = `${numbersWidth}px`
  numbers.style.marginRight = `${snapshot.gutterGap}px`
  numbers.style.color = snapshot.numberColor
  const code = document.createElement('div')
  code.className = 'editor-snapshot__code'

  snapshot.lines.forEach(({ guides = 0, tokens }, index) => {
    const line = document.createElement('div')
    line.style.height = `${snapshot.lineHeight}px`
    for (const [text, style] of tokens) {
      const token = document.createElement('span')
      token.textContent = text
      token.style.cssText = snapshot.styles[style] ?? ''
      line.append(token)
    }
    if (guides > 0) {
      line.style.background = `repeating-linear-gradient(to right, ${snapshot.guideColor} 0 1px, transparent 1px ${snapshot.indentWidth}px) 0 0 / ${guides * snapshot.indentWidth}px 100% no-repeat`
    }
    if (index === 0) {
      line.style.boxShadow = `inset 0 0 0 2px ${snapshot.currentLineBorder}`
      line.style.backgroundColor = snapshot.currentLineBackground
    }
    code.append(line)

    if (!snapshot.lineNumbers) return
    const number = document.createElement('div')
    number.textContent = String(index + 1)
    if (index === 0) number.style.color = snapshot.activeNumberColor
    numbers.append(number)
  })

  root.append(numbers, code)
  return root
}

/** Pinta las pestañas guardadas y, si hay una copia que les corresponda, el código. */
export function renderEditorSnapshot(): void {
  try {
    const saved = readSavedTabs()
    const snapshot = findSnapshot(saved?.active.content)
    const tabs = saved ?? { tabs: [{ id: '', content: DEFAULT_EDITOR_SNAPSHOT.source }], active: null }
    const container = document.querySelector('.tabs-container')
    if (container) renderTabs(container, tabs.tabs, tabs.active ?? tabs.tabs[0]!)
    if (snapshot) document.querySelector('#editor')?.prepend(createSnapshotElement(snapshot))
  } catch {
    // Sin copia válida, el editor aparece cuando Monaco está listo.
    removeEditorSnapshot()
  }
}

export function removeEditorSnapshot(): void {
  document.querySelector('.editor-snapshot')?.remove()
}
