import { configDefaults, defineConfig } from 'vitest/config'
import browserConfig from './vitest.browser.config'

// Keep IndexedDB, localStorage and DOM tests in Chromium. The console tests
// also need a real Node process to exercise stdout.
const browserFiles = [
  'src/console-values.test.ts',
  'src/editor-snapshot.test.ts',
  'src/history.test.ts',
  'src/tabs-language.test.ts',
  'src/webllm-model-cache.test.ts',
]

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'node',
          pool: 'threads',
          exclude: [...configDefaults.exclude, ...browserFiles],
        },
      },
      {
        test: {
          ...browserConfig.test,
          name: 'browser',
          include: browserFiles,
        },
      },
    ],
  },
})
