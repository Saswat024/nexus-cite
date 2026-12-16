import {
  getChatSessionsCollection,
  getMessagesCollection,
  getCitationsCollection,
  getDocumentsCollection,
  getDocumentChunksCollection,
  type CitationRef,
  type MongoSession,
  type MongoMessage,
} from "./db.ts";
import type { ChatMessage, CitationMeta } from "../../lib/atlas-types.ts";

// ---- Chat Sessions ----

export async function getUserSessions(userId: string): Promise<MongoSession[]> {
  const col = await getChatSessionsCollection();
  return col.find({ user_id: userId }).sort({ created_at: -1 }).toArray();
}

export async function getSessionById(
  sessionId: string,
  userId: string,
): Promise<MongoSession | null> {
  const col = await getChatSessionsCollection();
  return col.findOne({ id: sessionId, user_id: userId });
}

export async function createChatSession(
  userId: string,
  title: string = "New conversation",
): Promise<MongoSession> {
  const col = await getChatSessionsCollection();
  const session: MongoSession = {
    id: crypto.randomUUID(),
    user_id: userId,
    title,
    created_at: new Date(),
  };
  await col.insertOne(session);
  return session;
}

export async function updateSessionTitle(
  sessionId: string,
  userId: string,
  title: string,
): Promise<void> {
  const col = await getChatSessionsCollection();
  await col.updateOne({ id: sessionId, user_id: userId }, { $set: { title: title.trim() } });
}

export async function deleteChatSession(sessionId: string, userId: string): Promise<void> {
  const sessionsCol = await getChatSessionsCollection();
  const messagesCol = await getMessagesCollection();
  const citationsCol = await getCitationsCollection();

  const session = await sessionsCol.findOne({ id: sessionId, user_id: userId });
  if (!session) return;

  const messages = await messagesCol
    .find({ session_id: sessionId })
    .project<Pick<MongoMessage, "id">>({ id: 1 })
    .toArray();
  const messageIds = messages.map((m) => m.id);

  if (messageIds.length > 0) {
    await citationsCol.deleteMany({ message_id: { $in: messageIds } });
  }

  await messagesCol.deleteMany({ session_id: sessionId });
  await sessionsCol.deleteOne({ id: sessionId, user_id: userId });
}

// Generation uses only the six most recent messages, without citation joins.
export async function getRecentHistory(sessionId: string) {
  const col = await getMessagesCollection();
  const rows = await col
    .find({ session_id: sessionId })
    .sort({ created_at: -1, _id: -1 })
    .limit(6)
    .project<Pick<MongoMessage, "role" | "content">>({ _id: 0, role: 1, content: 1 })
    .toArray();
  return rows.reverse();
}

export async function getFirstQuestion(sessionId: string) {
  const col = await getMessagesCollection();
  const row = await col.findOne(
    { session_id: sessionId, role: "user" },
    {
      sort: { created_at: 1, _id: 1 },
      projection: { content: 1 },
    },
  );
  return row?.content;
}

async function loadReferences(messages: MongoMessage[]) {
  const refs = new Map<string, CitationRef[]>();
  const legacyIds: string[] = [];
  for (const message of messages) {
    if (message.role !== "assistant") continue;
    if (message.citations) refs.set(message.id, message.citations);
    else legacyIds.push(message.id);
  }
  if (legacyIds.length) {
    const col = await getCitationsCollection();
    const legacy = await col
      .find({ message_id: { $in: legacyIds } })
      .sort({ citation_index: 1 })
      .toArray();
    for (const row of legacy) {
      const list = refs.get(row.message_id) ?? [];
      list.push({
        chunk_id: row.chunk_id,
        citation_index: row.citation_index,
        relevance_score: row.relevance_score ?? null,
      });
      refs.set(row.message_id, list);
    }
  }
  return refs;
}

export async function getSessionMessagesWithCitations(
  sessionId: string,
  userId: string,
): Promise<ChatMessage[]> {
  if (!(await getSessionById(sessionId, userId))) throw new Error("Session not found");
  const messagesCol = await getMessagesCollection();
  const messages = await messagesCol
    .find({ session_id: sessionId })
    .sort({ created_at: 1, _id: 1 })
    .toArray();
  const refs = await loadReferences(messages);
  const chunkIds = [...new Set([...refs.values()].flat().map((ref) => ref.chunk_id))];
  const chunks = chunkIds.length
    ? await (await getDocumentChunksCollection()).find({ id: { $in: chunkIds } }).toArray()
    : [];
  const byId = new Map(chunks.map((c) => [c.id, c]));
  const docIds = [...new Set(chunks.map((c) => c.document_id))];
  const docs = docIds.length
    ? await (
        await getDocumentsCollection()
      )
        .find({ id: { $in: docIds }, uploaded_by: userId })
        .toArray()
    : [];
  const titles = new Map(docs.map((d) => [d.id, d.title]));
  return messages.map((message) => {
    const citations: CitationMeta[] = [];
    for (const ref of refs.get(message.id) ?? []) {
      const chunk = byId.get(ref.chunk_id);
      if (!chunk || !titles.has(chunk.document_id)) continue;
      citations.push({
        index: ref.citation_index,
        chunk_id: chunk.id,
        document_id: chunk.document_id,
        document_title: titles.get(chunk.document_id) || "Document",
        page_number: chunk.page_number,
        section_heading: chunk.section_heading,
        relevance_score: ref.relevance_score,
        content: chunk.content,
      });
    }
    return {
      id: message.id,
      role: message.role,
      content: message.content,
      created_at: message.created_at.toISOString(),
      citations,
    };
  });
}

type MessageInput = { sessionId: string; content: string } & (
  { role: "user" } | { role: "assistant"; citations: CitationMeta[] }
);

export async function insertMessage(args: MessageInput): Promise<MongoMessage> {
  const col = await getMessagesCollection();
  const message: MongoMessage = {
    id: crypto.randomUUID(),
    session_id: args.sessionId,
    role: args.role,
    content: args.content,
    created_at: new Date(),
  };
  if (args.role === "assistant") {
    message.citations = args.citations
      .map((c) => ({
        chunk_id: c.chunk_id,
        citation_index: c.index,
        relevance_score: c.relevance_score ?? 1,
      }))
      .sort((a, b) => a.citation_index - b.citation_index);
  }
  await col.insertOne(message);
  return message;
}
