import {registerHooks, createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';

// Reuse the host's installed packages; this test runner never downloads dependencies.
const installed = createRequire(pathToFileURL(`${process.env.DSH_TEST_MODULE_ROOT || '/app/profile-template/node_modules/.pnpm/node_modules'}/__tests__.cjs`));
registerHooks({resolve(specifier, context, nextResolve) {
  try {return nextResolve(specifier, context);} catch (error) {
    if (error.code !== 'ERR_MODULE_NOT_FOUND' || !specifier.startsWith('@deepseek-ai/')) throw error;
    return {url: pathToFileURL(installed.resolve(specifier)).href, shortCircuit: true};
  }
}});
