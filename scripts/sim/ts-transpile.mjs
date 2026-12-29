/**
 * Loads the app's TypeScript through the compiler instead of Node's type stripping.
 *
 * `ts-resolve.mjs` is enough for the pure modules the other checks import. The link is not one of
 * them: `DmeLinkError` uses a parameter property and several modules import a type without saying
 * `type`, and stripping can do neither. Same resolution rules, different last step.
 */
import { register } from 'node:module';

register('../ts-resolve-hooks.mjs', import.meta.url);
register('./ts-transpile-hooks.mjs', import.meta.url);
