// Qué colorea el código. Las gramáticas TextMate necesitan un motor de expresiones
// regulares, y el mejor depende del navegador:
// - Chromium: las suyas propias. Arrancan en menos de la mitad de tiempo que Oniguruma
//   y ahorran descargar su WebAssembly.
// - El resto: Oniguruma. En WebKit (Safari y la app de macOS) las nativas tardan unas
//   cinco veces más en el primer arranque.
// El script inline que genera scripts/vite-html.mjs precarga los ficheros con este
// mismo criterio.
type Highlighter = { langs: any[]; engine?: any }

export async function loadHighlighter(): Promise<Highlighter> {
  if ('userAgentData' in navigator) {
    try {
      const { langs, engine } = await import('./highlighter-native')
      return { langs, engine }
    } catch {
      // Chromium anterior a la 112: no entiende la sintaxis de esas expresiones.
    }
  }
  const { default: langs } = await import('virtual:monaco-script-grammars')
  return { langs }
}
