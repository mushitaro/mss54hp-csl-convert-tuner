import { answer, notServed, openOn, type OpenEnv } from './_open';

/** GET /api/open — whether this deployment has the free link, and where its two ends are. Asked with nothing. */
export const onRequestGet: PagesFunction<OpenEnv> = async ({ env }) => {
    if (!openOn(env) || !env.OPEN_TAB_URL || !env.OPEN_MCP_URL) return notServed();
    return answer({ on: true, tab: env.OPEN_TAB_URL, mcp: env.OPEN_MCP_URL });
};
