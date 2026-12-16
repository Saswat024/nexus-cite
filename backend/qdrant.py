"""
Qdrant Cloud client: hybrid search (dense + lexical sparse with RRF fusion) and vector lifecycle management.
"""

from __future__ import annotations

import asyncio
import os
from typing import Any, Optional
from pydantic import BaseModel
import httpx

from .embeddings import DENSE_DIM, sparse_vector

COLLECTION = "rag_chunks"


class QdrantPayload(BaseModel):
    document_id: str
    chunk_id: str
    page_number: Optional[int] = None
    section_heading: Optional[str] = None
    user_id: str
    content: str


class HybridHit(BaseModel):
    id: str
    score: float
    payload: QdrantPayload


class UpsertPoint(BaseModel):
    id: str
    dense: list[float]
    text: str
    payload: QdrantPayload


def _get_config() -> tuple[str, str]:
    url = os.environ.get("QDRANT_URL")
    key = os.environ.get("QDRANT_API_KEY")
    if not url or not key:
        raise ValueError("Missing QDRANT_URL or QDRANT_API_KEY in environment")
    return url.rstrip("/"), key


_ensured = False


async def qdrant_request_async(path: str, method: str = "GET", json_body: Any = None) -> dict[str, Any]:
    url, key = _get_config()
    headers = {
        "api-key": key,
        "Content-Type": "application/json",
    }
    async with httpx.AsyncClient(timeout=60.0) as client:
        res = await client.request(
            method=method,
            url=f"{url}{path}",
            headers=headers,
            json=json_body,
        )
        if res.status_code >= 400:
            raise RuntimeError(f"Qdrant {path} failed ({res.status_code}): {res.text[:300]}")
        return res.json() if res.text else {}


def qdrant_request(path: str, method: str = "GET", json_body: Any = None) -> dict[str, Any]:
    url, key = _get_config()
    headers = {
        "api-key": key,
        "Content-Type": "application/json",
    }
    with httpx.Client(timeout=60.0) as client:
        res = client.request(
            method=method,
            url=f"{url}{path}",
            headers=headers,
            json=json_body,
        )
        if res.status_code >= 400:
            raise RuntimeError(f"Qdrant {path} failed ({res.status_code}): {res.text[:300]}")
        return res.json() if res.text else {}


_setup_lock = asyncio.Lock()


def _collection_exists(response: dict) -> bool:
    return any(c["name"] == COLLECTION for c in response["result"]["collections"])


def _check_schema(info: dict) -> None:
    # Migration is an explicit operator action. Never drop an index on a read.
    params = info["result"]["config"]["params"]
    size = params.get("vectors", {}).get("dense", {}).get("size")
    if size != DENSE_DIM or "lexical" not in (params.get("sparse_vectors") or {}):
        raise RuntimeError(
            f"Incompatible collection {COLLECTION}: expected dense size {DENSE_DIM} "
            "and lexical sparse vectors. Migrate the index before continuing."
        )


def _collection_setup():
    path = f"/collections/{COLLECTION}"
    yield path, {
        "vectors": {"dense": {"size": DENSE_DIM, "distance": "Cosine"}},
        "sparse_vectors": {"lexical": {"modifier": "idf"}},
    }
    for field in ("document_id", "user_id"):
        yield f"{path}/index", {"field_name": field, "field_schema": "keyword"}


async def ensure_collection_async() -> None:
    global _ensured
    if _ensured:
        return
    async with _setup_lock:
        if _ensured:
            return
        if _collection_exists(await qdrant_request_async("/collections")):
            _check_schema(await qdrant_request_async(f"/collections/{COLLECTION}"))
        else:
            for path, body in _collection_setup():
                await qdrant_request_async(path, method="PUT", json_body=body)
        _ensured = True


def ensure_collection() -> None:
    global _ensured
    if _ensured:
        return
    if _collection_exists(qdrant_request("/collections")):
        _check_schema(qdrant_request(f"/collections/{COLLECTION}"))
    else:
        for path, body in _collection_setup():
            qdrant_request(path, method="PUT", json_body=body)
    _ensured = True


def _point_batches(points: list[UpsertPoint] | list[dict]):
    normalized = [p if isinstance(p, UpsertPoint) else UpsertPoint(**p) for p in points]
    for start in range(0, len(normalized), 64):
        yield {"points": [
            {
                "id": point.id,
                "vector": {"dense": point.dense, "lexical": sparse_vector(point.text)},
                "payload": point.payload.model_dump(),
            }
            for point in normalized[start:start + 64]
        ]}


async def upsert_chunks_async(points: list[UpsertPoint] | list[dict]) -> None:
    await ensure_collection_async()
    for body in _point_batches(points):
        await qdrant_request_async(
            f"/collections/{COLLECTION}/points?wait=true", method="PUT", json_body=body
        )


def upsert_chunks(points: list[UpsertPoint] | list[dict]) -> None:
    ensure_collection()
    for body in _point_batches(points):
        qdrant_request(f"/collections/{COLLECTION}/points?wait=true", method="PUT", json_body=body)


async def replace_document_points(
    document_id: str, user_id: str, points: list[UpsertPoint]
) -> None:
    """Retire only the previous IDs after all newly generated UUIDs are indexed."""
    if not points or any(
        p.payload.document_id != document_id or p.payload.user_id != user_id for p in points
    ):
        raise ValueError("Expected replacement points for one document and owner")

    await ensure_collection_async()
    path = f"/collections/{COLLECTION}/points"
    query = {
        "filter": {"must": [
            {"key": "document_id", "match": {"value": document_id}},
            {"key": "user_id", "match": {"value": user_id}},
        ]},
        "limit": 256,
        "with_payload": False,
        "with_vector": False,
    }
    old_ids = set()
    while True:
        page = await qdrant_request_async(f"{path}/scroll", method="POST", json_body=dict(query))
        result = page["result"]
        old_ids.update(point["id"] for point in result["points"])
        if result.get("next_page_offset") is None:
            break
        query["offset"] = result["next_page_offset"]

    await upsert_chunks_async(points)
    old_ids.difference_update(p.id for p in points)
    if old_ids:
        await qdrant_request_async(
            f"{path}/delete?wait=true", method="POST", json_body={"points": list(old_ids)}
        )


async def delete_by_document_async(document_id: str) -> None:
    """Delete all points associated with a document_id (Async)."""
    await ensure_collection_async()
    await qdrant_request_async(
        f"/collections/{COLLECTION}/points/delete?wait=true",
        method="POST",
        json_body={
            "filter": {
                "must": [{"key": "document_id", "match": {"value": document_id}}]
            }
        },
    )


def delete_by_document(document_id: str) -> None:
    """Delete all points associated with a document_id (Sync)."""
    ensure_collection()
    qdrant_request(
        f"/collections/{COLLECTION}/points/delete?wait=true",
        method="POST",
        json_body={
            "filter": {
                "must": [{"key": "document_id", "match": {"value": document_id}}]
            }
        },
    )


async def delete_by_user_async(user_id: str) -> None:
    """Delete all points associated with a user_id (Async)."""
    await ensure_collection_async()
    await qdrant_request_async(
        f"/collections/{COLLECTION}/points/delete?wait=true",
        method="POST",
        json_body={
            "filter": {
                "must": [{"key": "user_id", "match": {"value": user_id}}]
            }
        },
    )


def delete_by_user(user_id: str) -> None:
    """Delete all points associated with a user_id (Sync)."""
    ensure_collection()
    qdrant_request(
        f"/collections/{COLLECTION}/points/delete?wait=true",
        method="POST",
        json_body={
            "filter": {
                "must": [{"key": "user_id", "match": {"value": user_id}}]
            }
        },
    )


def _search_body(dense_vector, query_text, user_id, document_ids, limit):
    must: list[dict[str, Any]] = [{"key": "user_id", "match": {"value": user_id}}]
    if document_ids:
        must.append({"key": "document_id", "match": {"any": document_ids}})
    filt = {"must": must}

    return {
        "prefetch": [
            {"query": dense_vector, "using": "dense", "filter": filt, "limit": limit * 2},
            {"query": sparse_vector(query_text), "using": "lexical", "filter": filt, "limit": limit * 2},
        ],
        "query": {"fusion": "rrf"},
        "limit": limit,
        "with_payload": True,
    }


def _search_hits(res: dict) -> list[HybridHit]:
    raw_points = res.get("result", {}).get("points", [])
    return [
        HybridHit(
            id=p["id"],
            score=float(p.get("score", 0.0)),
            payload=QdrantPayload(**p.get("payload", {})),
        )
        for p in raw_points
    ]


async def hybrid_search_async(
    dense_vector: list[float],
    query_text: str,
    user_id: str,
    document_ids: Optional[list[str]] = None,
    limit: int = 20,
) -> list[HybridHit]:
    await ensure_collection_async()
    body = _search_body(dense_vector, query_text, user_id, document_ids, limit)
    return _search_hits(await qdrant_request_async(
        f"/collections/{COLLECTION}/points/query", method="POST", json_body=body
    ))


def hybrid_search(
    dense_vector: list[float],
    query_text: str,
    user_id: str,
    document_ids: Optional[list[str]] = None,
    limit: int = 20,
) -> list[HybridHit]:
    ensure_collection()
    body = _search_body(dense_vector, query_text, user_id, document_ids, limit)
    return _search_hits(qdrant_request(
        f"/collections/{COLLECTION}/points/query", method="POST", json_body=body
    ))
