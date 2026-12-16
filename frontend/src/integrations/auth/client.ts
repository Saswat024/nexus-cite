export type AuthUser = {
  id: string;
  email: string;
};

export type AuthSession = {
  access_token: string;
  token_type: string;
  user: AuthUser;
};

const STORAGE_KEY = "atlas_auth_session";

// This is a UI hint. Only the server verifies the signature and authorizes requests.
export function getSession(): AuthSession | null {
  if (typeof window === "undefined" || typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const session = JSON.parse(raw) as AuthSession;
    if (session?.access_token && session?.user?.id) {
      // Validate token expiration if available
      const payload = parseJwtPayload(session.access_token);
      if (payload?.exp && Math.floor(Date.now() / 1000) > payload.exp) {
        localStorage.removeItem(STORAGE_KEY);
        return null;
      }
      return session;
    }
    return null;
  } catch {
    return null;
  }
}

function parseJwtPayload(token: string): { sub: string; email: string; exp?: number } | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3 || !parts[1]) return null;
    const base64Url = parts[1];
    const base64 = base64Url.replace(/-/g, "+").replace(/_/g, "/");
    const jsonPayload = decodeURIComponent(
      atob(base64)
        .split("")
        .map((c) => "%" + ("00" + c.charCodeAt(0).toString(16)).slice(-2))
        .join(""),
    );
    return JSON.parse(jsonPayload);
  } catch {
    return null;
  }
}

export async function authenticate(
  mode: "signin" | "signup",
  credentials: { email: string; password: string },
) {
  const response = await fetch("/api/auth/" + mode, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(credentials),
  });
  const data = await response.json();
  if (!response.ok || !data.session?.access_token) {
    throw new Error(data.error || "Authentication failed");
  }
  localStorage.setItem(STORAGE_KEY, JSON.stringify(data.session));
}

export function clearSession() {
  localStorage.removeItem(STORAGE_KEY);
}
