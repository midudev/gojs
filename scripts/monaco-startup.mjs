// Monaco's startup work, split so it does not freeze the page. On a phone, the
// editor module alone runs for hundreds of milliseconds in one go.

import { replaceOnce } from './monaco-language-mode.mjs'

const SLICE_MS = 8
const STATEMENTS_PER_CHECK = 8

/**
 * editor-core.mjs is a bundle whose top level calls one `init_x()` per Monaco
 * module. Between them, let the browser handle input every few milliseconds.
 * Browsers without scheduler.yield() evaluate it in one go, as before.
 */
export function sliceModuleEvaluation(source) {
  let count = 0
  const sliced = source.replace(/^init_\w+\(\);$/gm, (statement) =>
    count++ % STATEMENTS_PER_CHECK === 0 ? `if (gojsShouldYield()) await gojsYield();\n${statement}` : statement,
  )
  if (count < 1000) throw new Error(`modern-monaco changed: only ${count} init calls in editor-core.mjs.`)
  return `let gojsSliceEnd = performance.now() + ${SLICE_MS};
const gojsShouldYield = () => performance.now() > gojsSliceEnd && !!globalThis.scheduler?.yield;
const gojsYield = async () => {
  await scheduler.yield();
  gojsSliceEnd = performance.now() + ${SLICE_MS};
};
${sliced}`
}

/**
 * Monaco creates an Error while it loads, only to compare against it later. To record
 * its stack, V8 parses the whole 4 MB module again: 160 ms on a phone. Nobody reads
 * that stack, so create the same object without one.
 */
export function skipSentinelStack(source) {
  return replaceOnce(
    source,
    'this._parseError = new Error();',
    'this._parseError = Object.create(Error.prototype);',
    'editor-core.mjs parse error sentinel',
  )
}

/**
 * core.mjs registers every language it knows, and Monaco rebuilds its whole
 * registry each time. The editor only needs two to start: the rest (code blocks
 * in AI answers) wait for idle time.
 */
export function deferLanguageRegistration(source) {
  return replaceOnce(
    source,
    '  allLanguages.forEach((id) => {\n',
    `  const gojsRegisterLanguages = (register) => {
    const startup = ["typescript", "javascript"];
    startup.forEach(register);
    const pending = [...allLanguages].filter((id) => !startup.includes(id));
    const whenIdle = globalThis.requestIdleCallback ?? ((callback) => setTimeout(callback, 200));
    const registerNext = () => {
      const end = performance.now() + ${SLICE_MS};
      while (pending.length > 0 && performance.now() < end) register(pending.shift());
      if (pending.length > 0) whenIdle(registerNext);
    };
    whenIdle(registerNext);
  };
  gojsRegisterLanguages((id) => {
`,
    'core.mjs language registration',
  )
}
