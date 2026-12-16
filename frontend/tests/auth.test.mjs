import assert from "node:assert/strict";
import test from "node:test";
import { authenticate, clearSession, getSession } from "../src/integrations/auth/client.ts";
import { signToken, verifyToken } from "../src/integrations/mongodb/auth.server.ts";

test("signing requires an application secret", () => {
  delete process.env.JWT_SECRET;
  delete process.env.AUTH_SECRET;
  assert.throws(() => signToken({ sub: "reader", email: "reader@example.org" }), /JWT_SECRET/);
});

test("the session client preserves the storage key and clears the session on sign-out", async (t) => {
  const storage = new Map();
  const user = { id: "reader", email: "reader@example.org" };
  process.env.JWT_SECRET = crypto.randomUUID();
  const token = signToken({ sub: user.id, email: user.email });
  globalThis.window = {};
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key) => storage.get(key),
      setItem: (key, value) => storage.set(key, value),
      removeItem: (key) => storage.delete(key),
    },
  });
  t.after(() => {
    delete globalThis.window;
    delete globalThis.localStorage;
  });
  t.mock.method(globalThis, "fetch", async (url) => {
    assert.equal(url, "/api/auth/signin");
    return Response.json({ session: { user, access_token: token, token_type: "bearer" } });
  });
  await authenticate("signin", { email: user.email, password: "test" });
  assert.ok(storage.has("atlas_auth_session"));
  assert.equal(verifyToken(getSession().access_token).sub, user.id);
  clearSession();
  assert.equal(getSession(), null);
});
