import { createServerFn } from "@tanstack/react-start";
import { verifyToken, getUserById } from "@/integrations/mongodb/auth.server";
import { credentials, createSession } from "@/integrations/auth/credentials.server";

export const signUpFn = createServerFn({ method: "POST" })
  .validator((data: { email: string; password: string }) => credentials.parse(data))
  .handler(async ({ data }) => createSession("signup", data));

export const signInFn = createServerFn({ method: "POST" })
  .validator((data: { email: string; password: string }) => credentials.parse(data))
  .handler(async ({ data }) => createSession("signin", data));

export const verifySessionFn = createServerFn({ method: "POST" })
  .validator((input: { token: string }) => input)
  .handler(async ({ data }) => {
    if (!data?.token) return { user: null };
    const payload = verifyToken(data.token);
    if (!payload?.sub) return { user: null };
    const user = await getUserById(payload.sub as string);
    return { user };
  });
