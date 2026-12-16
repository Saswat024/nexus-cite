// Opt-in only. Never read MONGODB_URI from the developer's environment.
import assert from "node:assert/strict";
import test from "node:test";
import { handleCredentials } from "../src/integrations/auth/credentials.server.ts";
import { verifyToken } from "../src/integrations/mongodb/auth.server.ts";
import { getMongoClient, getDb } from "../src/integrations/mongodb/client.ts";
import {
  createChatSession,
  getFirstQuestion,
  getRecentHistory,
  getSessionMessagesWithCitations,
  insertMessage,
} from "../src/integrations/mongodb/chat.ts";
import { requireDocument } from "../src/integrations/mongodb/operations.ts";

test("read legacy and embedded sources, enforce ownership and limit model history", async (t) => {
  const port = Number(process.env.TEST_MONGO_PORT);
  assert.ok(Number.isInteger(port) && port > 0 && port <= 65535);
  process.env.MONGODB_URI = "mongodb://127.0.0.1:" + port + "/?serverSelectionTimeoutMS=3000";
  process.env.MONGODB_DB_NAME = "atlas_test_" + crypto.randomUUID();
  const client = await getMongoClient();
  const db = await getDb();
  t.after(async () => {
    try {
      await db.dropDatabase();
    } finally {
      await client.close();
    }
  });

  process.env.JWT_SECRET = crypto.randomUUID();
  const request = () =>
    new Request("http://localhost/", {
      method: "POST",
      body: JSON.stringify({ email: "reader@example.com", password: "test-password" }),
    });
  const signup = await handleCredentials(request(), "signup");
  const signin = await handleCredentials(request(), "signin");
  assert.equal(signup.status, 200);
  assert.equal(signin.status, 200);
  const { session } = await signin.json();
  assert.equal(verifyToken(session.access_token).sub, (await signup.json()).user.id);

  const { id: sessionId } = await createChatSession("owner");
  await db.collection("documents").insertOne({ id: "doc", title: "Paper", uploaded_by: "owner" });
  await db.collection("document_chunks").insertOne({
    id: "chunk",
    document_id: "doc",
    content: "passage",
    page_number: 4,
    section_heading: null,
  });
  await assert.rejects(requireDocument("doc", "other"), /not found/);
  assert.equal((await requireDocument("doc", "owner")).title, "Paper");
  for (let i = 1; i <= 7; i++) {
    await insertMessage({ sessionId, role: "user", content: String(i) });
  }
  assert.equal(await getFirstQuestion(sessionId), "1");
  assert.deepEqual(
    await getRecentHistory(sessionId),
    ["2", "3", "4", "5", "6", "7"].map((content) => ({ role: "user", content })),
  );

  await db.collection("messages").insertOne({
    id: "old",
    session_id: sessionId,
    role: "assistant",
    content: "Old [1]",
    created_at: new Date(),
  });
  const ref = { chunk_id: "chunk", citation_index: 1, relevance_score: 0.9 };
  await db.collection("citations").insertOne({ ...ref, message_id: "old" });
  const answer = await insertMessage({
    sessionId,
    role: "assistant",
    content: "New [1]",
    citations: [{ index: 1, chunk_id: "chunk", relevance_score: 0.9 }],
  });
  const stored = await db.collection("messages").findOne({ id: answer.id });
  assert.deepEqual(stored.citations, [ref]);
  assert.equal(await db.collection("citations").countDocuments(), 1);
  await assert.rejects(getSessionMessagesWithCitations(sessionId, "other"), /not found/);
  const rows = await getSessionMessagesWithCitations(sessionId, "owner");
  assert.equal(rows.at(-1).citations[0].content, "passage");
  assert.deepEqual(rows.at(-2).citations, rows.at(-1).citations);
});
