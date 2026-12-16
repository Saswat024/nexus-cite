"""Prepare a complete document before replacing its index entries."""

import asyncio
import uuid

from pydantic import BaseModel

from .chunking import chunk_blocks
from .embeddings import embed_texts_async
from .parse import parse_document
from .qdrant import QdrantPayload, UpsertPoint, replace_document_points


class InvalidDocument(ValueError):
    """A document that cannot be parsed or has no indexable text."""


class IngestChunkResult(BaseModel):
    id: str
    content: str
    page_number: int
    section_heading: str | None = None
    chunk_index: int
    flagged_injection: bool = False


class IngestResponse(BaseModel):
    page_count: int
    chunk_count: int
    chunks: list[IngestChunkResult]


def _prepare(filename: str, content: bytes):
    try:
        parsed = parse_document(filename, content)
    except Exception as exc:
        raise InvalidDocument(f"Document parsing failed: {exc}") from exc
    chunks = chunk_blocks(parsed.blocks)
    if not chunks:
        raise InvalidDocument("No readable text found in document.")
    return parsed.page_count, chunks


async def ingest_document(
    *, document_id: str, user_id: str, filename: str, content: bytes
) -> IngestResponse:
    page_count, chunks = await asyncio.to_thread(_prepare, filename, content)
    vectors = await embed_texts_async([chunk.content for chunk in chunks])
    points = []
    results = []
    for chunk, vector in zip(chunks, vectors, strict=True):
        chunk_id = str(uuid.uuid4())
        payload = QdrantPayload(
            document_id=document_id,
            chunk_id=chunk_id,
            user_id=user_id,
            content=chunk.content,
            page_number=chunk.page_number,
            section_heading=chunk.section_heading,
        )
        points.append(UpsertPoint(id=chunk_id, dense=vector, text=chunk.content, payload=payload))
        results.append(IngestChunkResult(id=chunk_id, **chunk.model_dump()))

    await replace_document_points(document_id, user_id, points)
    return IngestResponse(page_count=page_count, chunk_count=len(results), chunks=results)
