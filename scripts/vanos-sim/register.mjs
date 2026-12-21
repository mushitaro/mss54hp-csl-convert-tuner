/**
 * Loader for the VANOS workflow simulation: the project's TypeScript resolver, plus `react` swapped
 * for a small hook host (react-shim.mjs) so the page's own hooks (useCamTest, useVanosChange,
 * useVanosTabs) run in Node without a DOM.
 *
 *     node --experimental-strip-types --import ./scripts/vanos-sim/register.mjs scripts/verify-vanos-workflow.mjs
 */
import { register } from 'node:module';
import { pathToFileURL } from 'node:url';

register('../ts-resolve-hooks.mjs', pathToFileURL(`${import.meta.dirname}/`));
register('./react-hooks.mjs', pathToFileURL(`${import.meta.dirname}/`));
