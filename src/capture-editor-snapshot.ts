import { EDITOR_SNAPSHOT_KEY, type EditorSnapshot } from './editor-snapshot'

// Suficientes para llenar una pantalla de 1760px de alto con el tamaño por defecto.
const MAX_LINES = 80
const MAX_LINE_LENGTH = 400

type Range = { start: number; end: number; className: string }

/** Lee el color y el estilo reales de cada clase de token. */
function createStyleReader(editorNode: HTMLElement) {
  const line = document.createElement('div')
  line.className = 'view-line'
  const probe = document.createElement('span')
  line.append(probe)
  editorNode.querySelector('.view-lines')!.append(line)

  const styles: string[] = []
  const indexes = new Map<string, number>()
  return {
    styles,
    dispose: () => line.remove(),
    indexOf(className: string): number {
      let index = indexes.get(className)
      if (index !== undefined) return index
      probe.className = className
      const { color, fontStyle, fontWeight, textDecorationLine, textUnderlinePosition } = getComputedStyle(probe)
      const css = [
        `color:${color}`,
        fontStyle === 'italic' && 'font-style:italic',
        fontWeight !== '400' && `font-weight:${fontWeight}`,
        textDecorationLine !== 'none' &&
          `text-decoration:${textDecorationLine};text-underline-position:${textUnderlinePosition}`,
      ]
        .filter(Boolean)
        .join(';')
      index = styles.indexOf(css)
      if (index === -1) index = styles.push(css) - 1
      indexes.set(className, index)
      return index
    },
  }
}

function readColors(editorNode: HTMLElement) {
  const theme = getComputedStyle(editorNode)
  const color = (name: string, fallback = 'transparent') => theme.getPropertyValue(`--vscode-${name}`).trim() || fallback
  const numberColor = color('editorLineNumber-foreground', 'currentColor')
  return {
    numberColor,
    activeNumberColor: color('editorLineNumber-activeForeground', numberColor),
    currentLineBorder: color('editor-lineHighlightBorder'),
    currentLineBackground: color('editor-lineHighlightBackground'),
    guideColor: color('editorIndentGuide-background1'),
  }
}

// Decoraciones que cambian el aspecto del código: colores de brackets y enlaces.
const STYLED_DECORATION = /bracket-highlighting|detected-link/

/** Trocea los tokens de una línea y les superpone los estilos de las decoraciones. */
function splitTokens(text: string, tokens: Range[], decorations: Range[]): Range[] {
  const cuts = new Set([0, text.length])
  for (const { start, end } of [...tokens, ...decorations]) cuts.add(start).add(Math.min(end, text.length))
  const offsets = [...cuts].sort((a, b) => a - b)
  return offsets.slice(0, -1).map((start, index) => ({
    start,
    end: offsets[index + 1]!,
    className: [...tokens, ...decorations]
      .filter((range) => range.start <= start && start < range.end)
      .map((range) => range.className)
      .join(' '),
  }))
}

/**
 * Guarda el principio del fichero activo tal y como Monaco lo pinta al arrancar:
 * sin scroll y con el cursor en la primera línea. Lee el modelo y no el DOM, así
 * que no importa dónde esté el scroll.
 */
export function captureEditorSnapshot(monaco: any, editor: any): EditorSnapshot | null {
  const options = monaco.editor.EditorOption
  const model = editor.getModel()
  const editorNode = editor.getDomNode() as HTMLElement | null
  // Con ajuste de línea, dónde se parte cada una depende del ancho.
  if (!model || !editorNode || editor.getOption(options.wordWrap) !== 'off') return null

  const lineCount = model.getLineCount() as number
  const captured = Math.min(lineCount, MAX_LINES)
  const layout = editor.getLayoutInfo()
  const font = editor.getOption(options.fontInfo)
  const tabSize = model.getOptions().tabSize as number
  const guides: number[] = editor.getOption(options.guides).indentation
    ? model.guides.getLinesIndentGuides(1, captured)
    : []

  const reader = createStyleReader(editorNode)
  try {
    model.tokenization.forceTokenization(captured)
    const lines: EditorSnapshot['lines'] = []
    for (let number = 1; number <= captured; number += 1) {
      const text = (model.getLineContent(number) as string).slice(0, MAX_LINE_LENGTH)
      const lineTokens = model.tokenization.getLineTokens(number)
      const tokens: Range[] = Array.from({ length: lineTokens.getCount() }, (_, index) => ({
        start: lineTokens.getStartOffset(index),
        end: lineTokens.getEndOffset(index),
        className: lineTokens.getClassName(index),
      }))
      const decorations: Range[] = model
        .getLineDecorations(number)
        .filter((item: any) => STYLED_DECORATION.test(item.options.inlineClassName ?? ''))
        .map((item: any) => ({
          start: item.range.startColumn - 1,
          end: item.range.endColumn - 1,
          className: item.options.inlineClassName,
        }))
      const line: EditorSnapshot['lines'][number] = { tokens: [] }
      if (guides[number - 1]) line.guides = guides[number - 1]
      for (const { start, end, className } of splitTokens(text, tokens, decorations)) {
        const style = reader.indexOf(className)
        const previous = line.tokens.at(-1)
        if (previous?.[1] === style) previous[0] += text.slice(start, end)
        else if (end > start) line.tokens.push([text.slice(start, end), style])
      }
      lines.push(line)
    }

    const isWhole = captured === lineCount
    const code = model.getValue() as string
    return {
      settings: localStorage.getItem('xjs-settings'),
      source: isWhole ? code : code.slice(0, model.getOffsetAt({ lineNumber: captured + 1, column: 1 })),
      isWhole,
      fontFamily: font.fontFamily,
      fontSize: font.fontSize,
      lineHeight: font.lineHeight,
      ligatures: font.fontFeatureSettings,
      paddingTop: editor.getOption(options.padding).top,
      digitWidth: font.maxDigitWidth,
      gutterGap: layout.contentLeft - layout.lineNumbersLeft - layout.lineNumbersWidth,
      lineNumbers: layout.lineNumbersWidth > 0,
      lineCount,
      indentWidth: tabSize * font.spaceWidth,
      ...readColors(editorNode),
      styles: reader.styles,
      lines,
    }
  } finally {
    reader.dispose()
  }
}

export function saveEditorSnapshot(monaco: any, editor: any): void {
  try {
    const snapshot = captureEditorSnapshot(monaco, editor)
    if (snapshot) localStorage.setItem(EDITOR_SNAPSHOT_KEY, JSON.stringify(snapshot))
    else localStorage.removeItem(EDITOR_SNAPSHOT_KEY)
  } catch {
    // Solo acelera el siguiente arranque: sin ella todo funciona igual.
  }
}
