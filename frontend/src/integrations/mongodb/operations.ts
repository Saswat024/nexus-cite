import {
  getDocumentsCollection,
  getDocumentChunksCollection,
  type MongoDocument,
  type MongoChunk,
} from "./db.ts";
import { uploadFileToGridFS, downloadFileFromGridFS, deleteFileFromGridFS } from "./client.ts";

// ---- Documents & GridFS ----

export async function createDocumentWithFile(args: {
  id?: string;
  title: string;
  filename: string;
  fileBuffer: Buffer | Uint8Array;
  userId: string;
}): Promise<MongoDocument> {
  const docId = args.id || crypto.randomUUID();
  const safeName = args.filename.replace(/[^a-zA-Z0-9._-]/g, "_");
  const storagePath = `${args.userId}/${crypto.randomUUID()}-${safeName}`;

  // Store raw file in MongoDB GridFS
  const { fileId } = await uploadFileToGridFS(safeName, args.fileBuffer, {
    documentId: docId,
    userId: args.userId,
    originalName: args.filename,
  });

  const col = await getDocumentsCollection();
  const doc: MongoDocument = {
    id: docId,
    title: args.title,
    storage_path: storagePath,
    gridfs_file_id: fileId,
    uploaded_by: args.userId,
    status: "processing",
    chunk_count: 0,
    page_count: null,
    error_message: null,
    created_at: new Date(),
  };

  await col.insertOne(doc);
  return doc;
}

export async function requireDocument(documentId: string, userId: string): Promise<MongoDocument> {
  const col = await getDocumentsCollection();
  if (typeof documentId !== "string" || !documentId) throw new Error("Document not found");
  const document = await col.findOne({ id: documentId, uploaded_by: userId });
  if (!document) throw new Error("Document not found");
  return document;
}

export async function getUserDocuments(userId: string): Promise<MongoDocument[]> {
  const col = await getDocumentsCollection();
  return col.find({ uploaded_by: userId }).sort({ created_at: -1 }).toArray();
}

export async function updateDocumentStatus(
  documentId: string,
  updates: Partial<Pick<MongoDocument, "status" | "page_count" | "chunk_count" | "error_message">>,
): Promise<void> {
  const col = await getDocumentsCollection();
  await col.updateOne({ id: documentId }, { $set: updates });
}

export async function deleteDocumentAndFile(doc: MongoDocument): Promise<void> {
  const col = await getDocumentsCollection();
  const documentId = doc.id;
  if (doc?.gridfs_file_id) {
    await deleteFileFromGridFS(doc.gridfs_file_id);
  }
  await col.deleteOne({ id: documentId });

  // Clean chunks
  const chunksCol = await getDocumentChunksCollection();
  await chunksCol.deleteMany({ document_id: documentId });
}

export async function deleteAllDocumentsForUser(userId: string): Promise<{ deletedCount: number }> {
  const col = await getDocumentsCollection();
  const docs = await col.find({ uploaded_by: userId }).toArray();

  for (const doc of docs) {
    if (doc.gridfs_file_id) {
      try {
        await deleteFileFromGridFS(doc.gridfs_file_id);
      } catch (err) {
        console.warn(`Could not delete GridFS file ${doc.gridfs_file_id}:`, err);
      }
    }
  }

  const docIds = docs.map((d) => d.id);
  if (docIds.length > 0) {
    const chunksCol = await getDocumentChunksCollection();
    await chunksCol.deleteMany({ document_id: { $in: docIds } });
    await col.deleteMany({ uploaded_by: userId });
  }

  return { deletedCount: docs.length };
}

export async function getDocumentFileBuffer(
  doc: MongoDocument,
): Promise<{ buffer: Buffer; filename: string }> {
  const documentId = doc.id;
  if (!doc || !doc.gridfs_file_id) {
    throw new Error(`Document ${documentId} or its GridFS file not found in MongoDB`);
  }
  const buffer = await downloadFileFromGridFS(doc.gridfs_file_id);
  return { buffer, filename: doc.storage_path };
}

// ---- Document Chunks ----

export async function replaceDocumentChunks(
  documentId: string,
  chunks: Array<{
    id: string;
    content: string;
    page_number: number;
    section_heading: string | null;
    chunk_index: number;
    flagged_injection: boolean;
    qdrant_point_id: string;
  }>,
): Promise<void> {
  const col = await getDocumentChunksCollection();
  await col.deleteMany({ document_id: documentId });

  if (chunks.length > 0) {
    const mongoChunks: MongoChunk[] = chunks.map((c) => ({
      ...c,
      document_id: documentId,
      created_at: new Date(),
    }));
    await col.insertMany(mongoChunks);
  }
}

export async function getChunksByIds(chunkIds: string[]): Promise<MongoChunk[]> {
  const col = await getDocumentChunksCollection();
  return col.find({ id: { $in: chunkIds } }).toArray();
}

export type { MongoDocument };
