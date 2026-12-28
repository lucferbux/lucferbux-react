import { handleMcp } from "../../server/mcp.ts";

export default (request: Request): Promise<Response> => handleMcp(request);

/** Netlify matches this path before the redirects, so before the SPA rewrite. */
export const config = {
  path: "/mcp",
  rateLimit: {
    windowSize: 60,
    windowLimit: 60,
    aggregateBy: ["ip", "domain"],
  },
};
