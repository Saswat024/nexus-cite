/**
 * MongoDB database collections and repositories for Atlas Research Assistant.
 */

import type { Collection, Document, IndexDescription } from "mongodb";
import { getDb } from "./client.ts";

export type MongoDocument = {
  id: string; // UUID string for API compatibility
  title: string;
  storage_path: string;
  gridfs_file_id?: string;
  uploaded_by: string;
  status: "processing" | "ready" | "failed";
  page_count?: number | null;
  chunk_count: number;
  error_message?: string | null;
  created_at: Date;
};

export type MongoChunk = {
  id: string;
  document_id: string;
  content: string;
  page_number: number;
  section_heading: string | null;
  chunk_index: number;
  qdrant_point_id: string;
  flagged_injection: boolean;
  created_at: Date;
};

export type MongoSession = {
  id: string;
  user_id: string;
  title: string;
  created_at: Date;
};

export type CitationRef = {
  chunk_id: string;
  citation_index: number;
  relevance_score: number | null;
};

export type MongoMessage = {
  // Legacy answers keep references in the separate citations collection.
  citations?: CitationRef[];
  id: string;
  session_id: string;
  role: "user" | "assistant";
  content: string;
  created_at: Date;
};

export type MongoCitation = {
  id: string;
  message_id: string;
  chunk_id: string;
  citation_index: number;
  relevance_score?: number | null | undefined;
  created_at: Date;
};

export type MongoUser = {
  id: string;
  email: string;
  password_hash: string;
  salt: string;
  created_at: Date;
};

// One initialization per collection per process. Concurrent requests share
// the same work, and a failed connection or index build can be retried.
function collection<T extends Document>(name: string, index: IndexDescription) {
  let ready: Promise<Collection<T>> | undefined;
  async function initialize() {
    const col = (await getDb()).collection<T>(name);
    await col.createIndexes([{ key: { id: 1 }, unique: true }, index]);
    return col;
  }
  return () => {
    ready ??= initialize().catch((error) => {
      ready = undefined;
      throw error;
    });
    return ready;
  };
}

export const getDocumentsCollection = collection<MongoDocument>("documents", {
  key: { uploaded_by: 1, created_at: -1 },
});
export const getDocumentChunksCollection = collection<MongoChunk>("document_chunks", {
  key: { document_id: 1 },
});
export const getChatSessionsCollection = collection<MongoSession>("chat_sessions", {
  key: { user_id: 1, created_at: -1 },
});
export const getMessagesCollection = collection<MongoMessage>("messages", {
  key: { session_id: 1, created_at: 1 },
});
export const getCitationsCollection = collection<MongoCitation>("citations", {
  key: { message_id: 1 },
});
export const getUsersCollection = collection<MongoUser>("users", {
  key: { email: 1 },
  unique: true,
});
