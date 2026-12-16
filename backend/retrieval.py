"""Search and rank passages once for both prompt construction and source display."""

import logging
from dataclasses import dataclass

from .embeddings import embed_query_async
from .groq import ChatMessage, ContextItem, build_context_block, condense_query_async
from .qdrant import HybridHit, hybrid_search_async
from .rerank import RerankResult, rerank_async

logger = logging.getLogger(__name__)
SEARCH_LIMIT = 20
CONTEXT_LIMIT = 5


@dataclass(frozen=True)
class Grounding:
    context: str
    citations: list[dict]


async def search(
    query: str, user_id: str, document_ids: list[str] | None, limit: int = SEARCH_LIMIT
) -> list[HybridHit]:
    return await hybrid_search_async(
        dense_vector=await embed_query_async(query),
        query_text=query,
        user_id=user_id,
        document_ids=document_ids,
        limit=limit,
    )


async def _rank(query: str, hits: list[HybridHit]) -> list[RerankResult]:
    try:
        ranked = await rerank_async(
            query=query,
            documents=[hit.payload.content for hit in hits],
            top_n=CONTEXT_LIMIT,
        )
        valid = [item for item in ranked if 0 <= item.index < len(hits)]
        if valid:
            return valid[:CONTEXT_LIMIT]
    except Exception as exc:
        logger.warning("Reranking unavailable (%s), using search order", type(exc).__name__)
    return [
        RerankResult(index=i, score=hit.score)
        for i, hit in enumerate(hits[:CONTEXT_LIMIT])
    ]


async def retrieve(
    *, question: str, history: list[ChatMessage], user_id: str,
    document_ids: list[str] | None, titles: dict[str, str],
) -> Grounding:
    query = await condense_query_async(question, history) if history else question
    hits = await search(query, user_id, document_ids)
    if not hits:
        return Grounding("", [])

    passages = []
    citations = []
    for index, rank in enumerate(await _rank(query, hits), start=1):
        payload = hits[rank.index].payload
        title = titles.get(payload.document_id, "Document")
        passage = ContextItem(
            index=index,
            content=payload.content,
            title=title,
            page_number=payload.page_number,
            section_heading=payload.section_heading,
        )
        passages.append(passage)
        citations.append({
            **passage.model_dump(exclude={"title"}),
            "document_title": title,
            "document_id": payload.document_id,
            "chunk_id": payload.chunk_id,
            "relevance_score": rank.score,
        })
    return Grounding(build_context_block(passages), citations)
