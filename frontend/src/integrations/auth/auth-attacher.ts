import { createMiddleware } from "@tanstack/react-start";
import { getSession } from "./client";

// Must be registered as a global `functionMiddleware` in `src/start.ts`; otherwise
// the browser never attaches the bearer token to serverFn RPCs.
export const attachAuth = createMiddleware({ type: "function" }).client(async ({ next }) => {
  const token = getSession()?.access_token;
  return next({
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
});
