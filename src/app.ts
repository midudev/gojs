// Entry of the playground document (app/index.html). It paints the real
// workbench shell right away, then loads the editor and the rest of the app.
import './app-shell'
import './resize-panels'

document.documentElement.dataset.shellReady = ''
void import('./main')
