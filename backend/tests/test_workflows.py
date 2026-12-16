import base64
import unittest
from unittest.mock import patch

import httpx

from backend import qdrant
from backend.qdrant import HybridHit, QdrantPayload, UpsertPoint
from backend.rerank import RerankResult
from backend.retrieval import Grounding, retrieve
from backend.server import app


def passage(chunk_id):
    return QdrantPayload(
        document_id="paper", user_id="reader", chunk_id=chunk_id,
        content=f"Passage {chunk_id}", page_number=2,
    )


class IndexTests(unittest.IsolatedAsyncioTestCase):
    async def test_incompatible_collection_is_never_deleted(self):
        listing = {"result": {"collections": [{"name": qdrant.COLLECTION}]}}
        config = {"result": {"config": {"params": {"vectors": {"dense": {"size": 4096}}}}}}
        with patch.object(qdrant, "_ensured", False):
            with patch.object(qdrant, "qdrant_request", side_effect=[listing, config]) as sync:
                with self.assertRaisesRegex(RuntimeError, "Incompatible"):
                    qdrant.ensure_collection()
                self.assertEqual(sync.call_count, 2)
            with patch.object(qdrant, "qdrant_request_async", side_effect=[listing, config]) as request:
                with self.assertRaisesRegex(RuntimeError, "Incompatible"):
                    await qdrant.ensure_collection_async()
                self.assertEqual(request.await_count, 2)
            self.assertFalse(qdrant._ensured)

    async def test_failed_second_batch_preserves_previous_points(self):
        points = [
            UpsertPoint(id=str(i), payload=passage(str(i)), text="example", dense=[1.0])
            for i in range(65)
        ]
        page = {"result": {"points": [{"id": "previous"}]}}
        with patch.object(qdrant, "_ensured", True), patch.object(
            qdrant, "qdrant_request_async", side_effect=[page, {}, RuntimeError("offline")]
        ) as request:
            with self.assertRaisesRegex(RuntimeError, "offline"):
                await qdrant.replace_document_points("paper", "reader", points)
        self.assertEqual([c.kwargs["method"] for c in request.await_args_list], ["POST", "PUT", "PUT"])

    async def test_replacement_retires_only_prior_ids_after_all_writes(self):
        point = UpsertPoint(id="new", payload=passage("new"), text="example", dense=[1.0])
        pages = [
            {"result": {"points": [{"id": "a"}], "next_page_offset": "b"}},
            {"result": {"points": [{"id": "b"}]}}, {}, {},
        ]
        with patch.object(qdrant, "_ensured", True), patch.object(
            qdrant, "qdrant_request_async", side_effect=pages
        ) as request:
            await qdrant.replace_document_points("paper", "reader", [point])
        first, second, upsert, delete = request.await_args_list
        filters = first.kwargs["json_body"]["filter"]["must"]
        self.assertEqual({f["key"]: f["match"]["value"] for f in filters},
                         {"document_id": "paper", "user_id": "reader"})
        self.assertEqual(second.kwargs["json_body"]["offset"], "b")
        self.assertEqual(upsert.kwargs["method"], "PUT")
        self.assertIn("/delete", delete.args[0])
        self.assertCountEqual(delete.kwargs["json_body"]["points"], ["a", "b"])


class RetrievalTests(unittest.IsolatedAsyncioTestCase):
    async def lookup(self, **mock):
        hits = [HybridHit(id=c, payload=passage(c), score=0.5) for c in ("a", "b")]
        with patch("backend.retrieval.search", return_value=hits), patch(
            "backend.retrieval.rerank_async", **mock
        ):
            return await retrieve(question="What?", history=[], user_id="reader",
                                  document_ids=["paper"], titles={"paper": "Study"})

    async def test_invalid_rank_cannot_shift_citation_scores(self):
        result = await self.lookup(return_value=[
            RerankResult(index=-1, score=0.99), RerankResult(index=1, score=0.84)
        ])
        self.assertEqual(len(result.citations), 1)
        self.assertEqual(result.citations[0]["relevance_score"], 0.84)
        self.assertEqual(result.citations[0]["chunk_id"], "b")
        self.assertIn("[1] Document: Study", result.context)
        self.assertIn("Passage b", result.context)

    async def test_reranker_failure_keeps_search_order(self):
        result = await self.lookup(side_effect=RuntimeError("offline"))
        self.assertEqual([c["chunk_id"] for c in result.citations], ["a", "b"])


class ApiTests(unittest.IsolatedAsyncioTestCase):
    async def post(self, path, body):
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test"
        ) as client:
            return await client.post("/api/rag/" + path, json=body)

    async def test_ingestion_returns_the_indexed_ids(self):
        data = base64.b64encode(b"# Results\n\nA sentence long enough to become a meaningful research passage.")
        with patch("backend.ingestion.embed_texts_async", return_value=[[1.0]]), patch(
            "backend.ingestion.replace_document_points"
        ) as replace:
            response = await self.post("ingest", {
                "document_id": "paper", "user_id": "reader", "filename": "doc.md",
                "file_base64": data.decode(),
            })
        self.assertEqual(response.status_code, 200)
        point = replace.await_args.args[2][0]
        self.assertEqual(response.json()["chunks"][0]["id"], point.payload.chunk_id)

    async def test_failed_generation_has_no_done_event(self):
        async def interrupted(**kwargs):
            yield "partial"
            raise RuntimeError("provider details")

        with patch("backend.api.retrieve", return_value=Grounding("text", [{"index": 1}])), patch(
            "backend.api.stream_groq_answer", interrupted
        ):
            response = await self.post("chat/stream", {
                "session_id": "s", "user_id": "reader", "question": "What?",
            })
        self.assertIn("event: error", response.text)
        self.assertNotIn("event: done", response.text)
        self.assertNotIn("provider details", response.text)
