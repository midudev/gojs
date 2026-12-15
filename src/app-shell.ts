// Se ejecuta ANTES de definir <resize-panels> y de mostrar la página, para que el
// primer frame ya sea el definitivo. Si no, pintaría el layout por defecto
// (horizontal, con chat) y se recolocaría al arrancar main.ts.
import { renderEditorSnapshot } from './editor-snapshot'

const root = document.documentElement
const embedMode = new URLSearchParams(window.location.search).get('embed')

function setHidden(selector: string, hidden: boolean): void {
  document.querySelector(selector)?.toggleAttribute('hidden', hidden)
}

function setOrientation(orientation: 'horizontal' | 'vertical'): void {
  document.querySelector('resize-panels')?.setAttribute('orientation', orientation)
  setHidden('#layout-horizontal-icon', orientation !== 'horizontal')
  setHidden('#layout-vertical-icon', orientation !== 'vertical')
}

function applySavedWorkbenchLayout(): void {
  try {
    const settings = JSON.parse(localStorage.getItem('xjs-settings') || 'null')
    const isMobile = window.matchMedia('(max-width: 767.98px)').matches
    const orientation = isMobile ? 'vertical' : settings?.layoutOrientation
    // En móvil se arranca en la vista de código: el resto de paneles empieza oculto.
    if (isMobile) {
      setHidden('.output-panel', true)
      setHidden('#chatbot-panel', true)
    }
    if (orientation === 'horizontal' || orientation === 'vertical') setOrientation(orientation)
    if (settings?.aiEnabled === false) {
      setHidden('#chatbot-panel', true)
      setHidden('#robot-icon', true)
      setHidden('#robot-off-icon', false)
    }
    if (settings?.autoRun === false) {
      setHidden('#pause-icon', true)
      setHidden('#play-icon', false)
    }
  } catch {
    // Sin ajustes válidos: main.ts aplica los valores por defecto.
  }
}

root.classList.toggle('is-desktop', '__TAURI_INTERNALS__' in window || '__TAURI__' in window)

if (embedMode === 'showcase') {
  root.classList.add('showcase-embed')
  setHidden('#chatbot-panel', true)
} else if (embedMode === 'agent-demo') {
  root.classList.add('agent-demo-embed')
  setOrientation('horizontal')
} else if (embedMode !== 'landing') {
  applySavedWorkbenchLayout()
  renderEditorSnapshot()
}

