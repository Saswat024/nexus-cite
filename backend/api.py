"""HTTP contracts and transport adapters for the Atlas RAG engine."""

import asyncio
import base64
import json
import os
from pathlib import Path
from typing import Optional

from dotenv import load_dotenv
from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from .chunking import Block, Chunk, chunk_blocks
from .embeddings import embed_texts_async, sparse_vector
from .groq import ChatMessage, generate_title_async, stream_groq_answer
from .ingestion import IngestResponse, InvalidDocument, ingest_document
from .parse import parse_document
from .qdrant import delete_by_document_async, delete_by_user_async
from .rerank import rerank_async
from .retrieval import SEARCH_LIMIT, retrieve, search

# Locate and load .env file from directory or project root
env_path = Path(__file__).resolve().parent / ".env"
if env_path.exists():
    load_dotenv(dotenv_path=env_path)
else:
    load_dotenv()

app = FastAPI(
    title="Atlas RAG Engine",
    description="Production-grade Python RAG service with hybrid search, BGE reranking and grounded citations.",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/")
async def root():
    return {
        "status": "ok",
        "service": "Nexus Cite RAG Microservice",
        "version": "1.0.0",
        "docs": "/docs",
    }


@app.get("/health")
async def health_check():
    return {
        "status": "ok",
        "has_qdrant_url": bool(os.environ.get("QDRANT_URL")),
        "has_groq_key": bool(os.environ.get("GROQ_API_KEY")),
        "has_hf_key": bool(os.environ.get("HUGGINGFACE_API_KEY")),
        "has_mongo_uri": bool(os.environ.get("MONGODB_URI")),
    }


class ChunkRequest(BaseModel):
    blocks: list[Block]


@app.post("/api/rag/chunk", response_model=list[Chunk])
async def api_chunk_blocks(req: ChunkRequest):
    return chunk_blocks(req.blocks)


class EmbedRequest(BaseModel):
    texts: list[str]


@app.post("/api/rag/embed")
async def api_embed_texts(req: EmbedRequest):
    dense = await embed_texts_async(req.texts)
    sparse = [sparse_vector(t) for t in req.texts]
    return {"dense": dense, "sparse": sparse}


class SearchRequest(BaseModel):
    query: str
    user_id: str
    document_ids: Optional[list[str]] = None
    limit: int = SEARCH_LIMIT


@app.post("/api/rag/search")
async def api_hybrid_search(req: SearchRequest):
    hits = await search(req.query, req.user_id, req.document_ids, req.limit)
    return {"hits": [h.model_dump() for h in hits]}


class RerankRequest(BaseModel):
    query: str
    documents: list[str]
    top_n: int = 5


@app.post("/api/rag/rerank")
async def api_rerank(req: RerankRequest):
    results = await rerank_async(
        query=req.query,
        documents=req.documents,
        top_n=req.top_n,
    )
    return {"results": [r.model_dump() for r in results]}


class IngestRequest(BaseModel):
    document_id: str
    user_id: str
    filename: str
    file_base64: str  # Base64 encoded file content


@app.post("/api/rag/ingest", response_model=IngestResponse)
async def api_ingest_document(req: IngestRequest):
    """Parse, chunk and embed a document, then replace its indexed passages."""
    try:
        content = base64.b64decode(req.file_base64)
    except ValueError as exc:
        raise HTTPException(400, detail=f"Invalid base64 document content: {exc}") from exc
    try:
        return await ingest_document(
            document_id=req.document_id, user_id=req.user_id,
            filename=req.filename, content=content,
        )
    except InvalidDocument as exc:
        raise HTTPException(400, detail=str(exc)) from exc


@app.delete("/api/rag/documents/{document_id}")
async def api_delete_document(document_id: str):
    """Delete all vectors and payload for a document from Qdrant."""
    await delete_by_document_async(document_id)
    return {"ok": True, "deleted": document_id}


@app.delete("/api/rag/documents/user/{user_id}")
async def api_delete_user_documents(user_id: str):
    """Delete all vectors and payload for all documents belonging to a user from Qdrant."""
    await delete_by_user_async(user_id)
    return {"ok": True, "deleted_user": user_id}


class ChatRequest(BaseModel):
    session_id: str
    question: str
    user_id: str
    document_ids: Optional[list[str]] = None
    document_titles: Optional[dict[str, str]] = None
    history: list[ChatMessage] = []


def _event(name: str, data: dict) -> str:
    return f"event: {name}\ndata: {json.dumps(data)}\n\n"


@app.post("/api/rag/chat/stream")
async def api_chat_stream(req: ChatRequest):
    grounding = await retrieve(
        question=req.question, history=req.history, user_id=req.user_id,
        document_ids=req.document_ids, titles=req.document_titles or {},
    )

    async def events():
        sources = {"citations": grounding.citations}
        if grounding.citations:
            yield _event("sources", sources)
            try:
                async for token in stream_groq_answer(
                    question=req.question, context=grounding.context, history=req.history
                ):
                    yield _event("token", {"text": token})
            except Exception:
                yield _event("error", {"message": "Generation interrupted. Please try again."})
                return
        else:
            yield _event("token", {"text": (
                "The provided documents don't contain enough information to answer that. "
                "Upload or select a document first."
            )})
        yield _event("done", sources)

    return StreamingResponse(
        events(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


class GenerateTitleRequest(BaseModel):
    query: str
    context: Optional[str] = None


@app.post("/api/rag/generate-title")
async def api_generate_title(req: GenerateTitleRequest):
    """Generate a clean, concise 3-5 word conversation title using Groq with fast fallback."""
    title = await generate_title_async(req.query, req.context)
    return {"title": title}


@app.post("/api/rag/parse")
async def api_parse_document(file: UploadFile = File(...)):
    content = await file.read()
    try:
        result = await asyncio.to_thread(parse_document, file.filename or "unknown", content)
        return result.model_dump()
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))
