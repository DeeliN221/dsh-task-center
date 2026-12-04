/**
 * Type entry for the vendored host build.
 *
 * The package publishes its declarations under `lib/types` (package.json
 * "types"); this shim lets this plugin's own TypeScript resolve the relative
 * `../vendor/task-board/lib/index.js` runtime import to those declarations.
 * Generated assets stay untouched: only this type entry is added.
 */
export * from "./types/index.js";
