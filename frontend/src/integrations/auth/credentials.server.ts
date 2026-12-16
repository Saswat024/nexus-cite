import { z } from "zod";
import { loginUser, registerUser } from "../mongodb/auth.server.ts";

export const credentials = z.object({ email: z.string().min(1), password: z.string().min(1) });

export async function createSession(mode: "signin" | "signup", data: z.infer<typeof credentials>) {
  const action = mode === "signup" ? registerUser : loginUser;
  const { user, token } = await action(data.email, data.password);
  return { user, session: { access_token: token, token_type: "bearer", user } };
}

export async function handleCredentials(request: Request, mode: "signin" | "signup") {
  const input = credentials.safeParse(await request.json().catch(() => null));
  if (!input.success) {
    return Response.json({ error: "Email and password are required." }, { status: 400 });
  }
  try {
    return Response.json(await createSession(mode, input.data));
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (
      /^(Invalid login credentials|Invalid email address|Password must|An account with this email)/.test(
        message,
      )
    ) {
      return Response.json({ error: message }, { status: 400 });
    }
    console.error("Authentication service failed", error);
    return Response.json(
      { error: "Sign-in is temporarily unavailable. Please try again." },
      { status: 503 },
    );
  }
}
