/** Resolve hook: every `react` import except the shim's own goes to the shim. */
const SHIM = new URL('./react-shim.mjs', import.meta.url).href;

export async function resolve(specifier, context, nextResolve) {
    if (specifier === 'react' && context.parentURL !== SHIM) return { url: SHIM, shortCircuit: true };
    return nextResolve(specifier, context);
}
