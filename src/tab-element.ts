const MAX_TITLE_LENGTH = 24

/** Nombre visible de una pestaña: el personalizado o la primera línea del código. */
export function tabTitle(name: string | undefined, code: string): string {
  // Sin los marcadores de comentario: `// fizzbuzz` se muestra como `fizzbuzz`.
  const title =
    name ||
    (code.split('\n', 1)[0] || '')
      .trim()
      .replace(/^(?:\/\/+|\/\*+|\*+)\s*/, '')
      .replace(/\s*\*\/$/, '')
  if (!title) return 'untitled'
  return title.length > MAX_TITLE_LENGTH ? title.slice(0, MAX_TITLE_LENGTH - 1) + '…' : title
}

/** Pestaña sin comportamiento: tabs.ts le añade los eventos. */
export function createTabElement(title: string, language: 'typescript' | 'javascript', isActive: boolean) {
  const tabEl = document.createElement('div')
  tabEl.className = 'tab-item' + (isActive ? ' active' : '')
  tabEl.dataset.language = language
  tabEl.title = title
  tabEl.setAttribute('role', 'tab')
  tabEl.setAttribute('aria-label', title)
  tabEl.setAttribute('aria-selected', String(isActive))
  tabEl.tabIndex = isActive ? 0 : -1

  const nameEl = document.createElement('span')
  nameEl.className = 'tab-name'
  nameEl.textContent = title

  // El botón de cierre está siempre para conservar un área de click uniforme.
  const closeEl = document.createElement('button')
  closeEl.type = 'button'
  closeEl.className = 'tab-close'
  closeEl.setAttribute('aria-label', `Close ${title}`)
  closeEl.innerHTML = `
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" class="icon icon-tabler icons-tabler-outline icon-tabler-x">
        <path stroke="none" d="M0 0h24v24H0z" fill="none"/>
        <path d="M18 6l-12 12" />
        <path d="M6 6l12 12" />
      </svg>
    `

  tabEl.append(nameEl, closeEl)
  return { tabEl, nameEl, closeEl }
}

export function createTabList(): HTMLDivElement {
  const list = document.createElement('div')
  list.className = 'tabs-list'
  list.setAttribute('role', 'tablist')
  list.setAttribute('aria-label', 'Open files')
  return list
}

export function createAddTabButton(): HTMLButtonElement {
  const addBtn = document.createElement('button')
  addBtn.className = 'tab-add'
  addBtn.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" class="icon icon-tabler icons-tabler-outline icon-tabler-plus"><path stroke="none" d="M0 0h24v24H0z" fill="none"/><path d="M12 5l0 14" /><path d="M5 12l14 0" /></svg>`
  addBtn.title = 'New tab (Ctrl/Cmd+T)'
  return addBtn
}
