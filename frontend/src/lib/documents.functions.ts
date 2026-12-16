import { createServerFn } from "@tanstack/react-start";
import { requireAuth } from "@/integrations/auth/auth-middleware";
import {
  createDocumentWithFile,
  requireDocument,
  getUserDocuments,
  updateDocumentStatus,
  deleteDocumentAndFile,
  deleteAllDocumentsForUser,
  getDocumentFileBuffer,
  replaceDocumentChunks,
} from "@/integrations/mongodb/operations";
import {
  ingestDocumentInPython,
  deleteDocumentInPython,
  deleteAllUserDocumentsInPython,
} from "./rag/client";

/**
 * Upload a document file to MongoDB GridFS and ingest it through the Python RAG engine.
 */
export const uploadAndIngestDocument = createServerFn({ method: "POST" })
  .middleware([requireAuth])
  .validator((input: { filename: string; fileBase64: string; title?: string }) => {
    if (!input?.filename || !input?.fileBase64) {
      throw new Error("filename and fileBase64 are required");
    }
    return input;
  })
  .handler(async ({ data, context }) => {
    const { userId } = context;
    const fileBytes = Buffer.from(data.fileBase64, "base64");
    const title = data.title || data.filename.replace(/\.(pdf|docx|md|markdown|txt)$/i, "");

    // 1. Store the file in MongoDB GridFS and create document record in MongoDB
    const doc = await createDocumentWithFile({
      title,
      filename: data.filename,
      fileBuffer: fileBytes,
      userId,
    });

    const result = await indexDocument(doc.id, userId, data.filename, fileBytes);
    return { ...result, documentId: doc.id };
  });

async function indexDocument(
  documentId: string,
  userId: string,
  filename: string,
  fileBytes: Uint8Array,
) {
  try {
    // 2. Execute parse, chunk, embed, and Qdrant upsert pipeline in Python
    const pythonRes = await ingestDocumentInPython({
      documentId,
      userId,
      filename,
      fileBytes,
    });

    if (!pythonRes.chunks.length) {
      throw new Error("No readable text found in document");
    }

    // 3. Persist chunk records into MongoDB
    await replaceDocumentChunks(
      documentId,
      pythonRes.chunks.map((c) => ({
        ...c,
        qdrant_point_id: c.id,
      })),
    );

    // 4. Update document status in MongoDB
    await updateDocumentStatus(documentId, {
      status: "ready",
      page_count: pythonRes.page_count,
      chunk_count: pythonRes.chunk_count,
      error_message: null,
    });

    return {
      ok: true,
      chunks: pythonRes.chunk_count,
      pages: pythonRes.page_count,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Ingestion failed";
    await updateDocumentStatus(documentId, {
      status: "failed",
      error_message: message.slice(0, 500),
    });
    throw new Error(message);
  }
}

/**
 * Re-run ingestion on an existing document in MongoDB GridFS.
 */
export const ingestDocument = createServerFn({ method: "POST" })
  .middleware([requireAuth])
  .validator((input: { documentId: string }) => {
    if (!input?.documentId) throw new Error("documentId is required");
    return input;
  })
  .handler(async ({ data, context }) => {
    const { userId } = context;

    const doc = await requireDocument(data.documentId, userId);
    const { buffer, filename } = await getDocumentFileBuffer(doc);
    return indexDocument(doc.id, userId, filename, buffer);
  });

/**
 * List all documents for the authenticated user from MongoDB.
 */
export const getDocuments = createServerFn({ method: "GET" })
  .middleware([requireAuth])
  .handler(async ({ context }) => {
    const { userId } = context;
    const docs = await getUserDocuments(userId);
    return docs.map((d) => ({
      id: d.id,
      title: d.title,
      status: d.status,
      chunk_count: d.chunk_count,
      page_count: d.page_count ?? null,
      error_message: d.error_message ?? null,
      created_at: d.created_at.toISOString(),
    }));
  });

/**
 * Removes a document, its GridFS chunks, MongoDB metadata, and Qdrant vectors.
 */
export const deleteDocument = createServerFn({ method: "POST" })
  .middleware([requireAuth])
  .validator((input: { documentId: string }) => input)
  .handler(async ({ data, context }) => {
    const doc = await requireDocument(data.documentId, context.userId);
    // 1. Delete vectors from Qdrant
    await deleteDocumentInPython(doc.id);
    // 2. Delete file from GridFS and metadata from MongoDB
    await deleteDocumentAndFile(doc);
    return { ok: true };
  });

/**
 * Removes all documents, their GridFS files, MongoDB chunks, and Qdrant vectors for the authenticated user.
 */
export const deleteAllDocuments = createServerFn({ method: "POST" })
  .middleware([requireAuth])
  .handler(async ({ context }) => {
    const { userId } = context;
    const docs = await getUserDocuments(userId);
    const docIds = docs.map((d) => d.id);

    // 1. Delete vectors from Qdrant
    await deleteAllUserDocumentsInPython(userId, docIds);

    // 2. Delete files from GridFS, chunks, and metadata from MongoDB
    const result = await deleteAllDocumentsForUser(userId);

    return { ok: true, deletedCount: result.deletedCount };
  });
