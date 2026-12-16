"""Test process only. Local Qdrant plus deterministic provider endpoints."""
import json
import os

import uvicorn
from fastapi.responses import StreamingResponse
from qdrant_client import QdrantClient, models

if os.getenv("NEXUS_E2E") != "isolated":
    raise RuntimeError("Use the isolated end-to-end runner")

from backend import qdrant
from backend.server import app

db = QdrantClient(":memory:")
collection = qdrant.COLLECTION
db.create_collection(
    collection,
    vectors_config={"dense": models.VectorParams(size=384, distance=models.Distance.COSINE)},
    sparse_vectors_config={"lexical": models.SparseVectorParams(modifier=models.Modifier.IDF)},
)


async def local_index(path, method="GET", json_body=None):
    if path == "/collections":
        return {"result": db.get_collections().model_dump()}
    if path == f"/collections/{collection}":
        return {"result": db.get_collection(collection).model_dump()}
    if path.endswith("/scroll"):
        rows, offset = db.scroll(collection, scroll_filter=models.Filter(**json_body["filter"]),
                                 with_payload=False, limit=json_body["limit"], offset=json_body.get("offset"))
        return {"result": {"points": [r.model_dump() for r in rows], "next_page_offset": offset}}
    if path.endswith("/points?wait=true"):
        db.upsert(collection, [models.PointStruct(**p) for p in json_body["points"]])
        return {}
    if path.endswith("/query"):
        query = models.QueryRequest(**json_body)
        result = db.query_points(collection, query=query.query, prefetch=query.prefetch,
                                 limit=query.limit, with_payload=True)
        return {"result": result.model_dump()}
    if path.endswith("/delete?wait=true"):
        selector = models.Filter(**json_body["filter"]) if "filter" in json_body else json_body["points"]
        db.delete(collection, selector)
        return {}
    raise AssertionError(path)


qdrant.qdrant_request_async = local_index


@app.post("/rerank")
async def rerank(body: dict):
    return [{"index": i, "score": 0.95 - i / 10} for i in range(len(body["texts"]))]


@app.post("/chat/completions")
async def completion(body: dict):
    if not body.get("stream"):
        return {"choices": [{"message": {"content": "Orchard field study"}}]}
    prompt = body["messages"][-1]["content"]
    assert "42 pears" in prompt and "99 apples" not in prompt, prompt
    def frames():
        for text in ("The harvest yielded ", "42 pears ", "[1]."):
            yield "data: " + json.dumps({"choices": [{"delta": {"content": text}}]}) + "\n\n"
        yield "data: [DONE]\n\n"
    return StreamingResponse(frames(), media_type="text/event-stream")


if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=18917)
