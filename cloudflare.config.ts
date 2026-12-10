import { defineConfig } from 'cf/config'

export default defineConfig({
  worker: {
    name: 'gojs',
    compatibilityDate: '2025-10-02',
    assets: {
      notFoundHandling: 'single-page-application',
    },
  },
})
