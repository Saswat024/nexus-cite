# Brooks-Lint — Architecture Audit

## Module dependency graph

~~~mermaid
graph TD
  UI[React routes] --> Session[Browser session client]
  Session -. HTTP .-> Auth[Credential handlers]
  UI -. RPC and HTTP .-> Routes[TanStack server functions and chat route]
  Routes --> Guard[Auth middleware and token verification]
  Auth --> Mongo[MongoDB repositories]
  Routes --> Mongo
  Routes --> Relay[Chat response relay]
  Relay -. save callback .-> Mongo
  Routes --> Client[Python service client]
  Client -. HTTP and SSE .-> API[FastAPI routes]
  API --> Ingest[Document ingestion]
  API --> Retrieval[Passage retrieval]
  API --> Groq[Generation]
  Ingest --> Parsing[Parsing and chunking]
  Ingest --> Embeddings[FastEmbed]
  Retrieval --> Embeddings
  Retrieval --> Rank[BGE reranking]
  Retrieval --> Groq
  Retrieval --> Index[Qdrant adapter]
  Ingest --> Index
  classDef reviewed fill:#51cf66,color:#111
  classDef warning fill:#ffd43b,color:#111
  class Session,Guard,Auth,Relay,Retrieval,Ingest reviewed
  class Index,Mongo,Routes warning
~~~

Solid arrows show source dependencies grouped by responsibility. Dotted arrows
show runtime calls. Uncolored modules provide context and were not independently
audited. No team ownership assumptions enter the assessment.

## Findings and changes

- **R5 — Service boundaries.** HTTP code in the former Python server assembled
  points, performed retrieval and formatted citations. The entry point now
  delegates to backend/api.py. Ingestion and retrieval can run without an HTTP
  request. Both Uvicorn launch paths import the same package modules.
- **R6 — Index lifecycle.** Startup checks previously deleted an existing collection
  on dimension mismatch. Both Qdrant clients now reject incompatible schemas.
  Ingestion builds every point first, snapshots prior IDs for that owner and
  document, then retires those IDs only after the last successful upsert.
- **R3 — Citation numbering.** Filtering an invalid rank previously shifted the
  score applied to subsequent sources. Retrieval now constructs prompt passages
  and client metadata from the same ranked item.
- **R2 — Persistence.** New answers contain small citation references in the
  same MongoDB document. The relay waits for the save before emitting completion.
  Legacy citation rows are still read. Rolling back to an old reader would hide
  references written by the new version. Deploy readers and writers together.
- **R4 — Query cost.** Generation reads six recent messages in chronological order.
  Title generation reads the first question. Both avoid loading every source.
  Collection initialization is shared by concurrent requests and retries after failure.
- **R5 — Authentication.** The browser retains the existing storage key. The
  server verifies tokens using JWT_SECRET or AUTH_SECRET. Deployments that used
  fallback keys must configure a secret and sign in again. The server checks
  ownership before loading conversations, re-indexing a file or deleting it.

## Verification and limitations

The 12 OpenAPI paths and schemas matched the baseline after excluding the updated
ingestion description. In-process HTTP tests cover ingestion and interrupted
generation. Provider simulations cover reranker failure, invalid ranks, incompatible
schemas, pagination and partial batch failure. A temporary local MongoDB database
verified account creation, sign-in, ownership, history limits and both citation formats.

**Warning — Cross-store consistency.** Qdrant, GridFS and MongoDB have separate
writes. A failed batch can leave a partial new generation alongside the old one.
Concurrent replacements can leave duplicates. The caller should serialize
re-indexing for the same document. A durable job or version protocol would be
needed for crash recovery. Historical references depend on their original chunks.

**Warning — Service access.** The Python service trusts the identity supplied by
the application server. Keep its endpoints restricted to trusted callers. Network
exposure and live provider configuration were not evaluated.

The assessment covers the inspected paths. No project-wide numeric score is
assigned. The initial sweep below is historical. Its separate citation write
finding is superseded by the integration test above.

---

# Brooks-Lint — Full Sweep Report

**Mode** Full Sweep

**Scope** Nexus Cite frontend and backend. The review followed the sign-in, session,
generation, citation and storage paths. Generated output and dependencies were excluded.

## Dimension summary

| Pass | Evidence | Applied | Remaining |
| --- | --- | ---: | ---: |
| Review | Auth form, chat state, citation rendering | 3 | 0 |
| Test | No tracked tests at baseline | 1 | 0 |
| Debt | TypeScript, ESLint, formatting | 2 | 1 |
| Architecture | Provider through browser and database | 1 | 1 |

Counts group related edits by cause. Seven of nine findings were addressed.
No changes were reverted or exhausted the retry limit.

## Iteration history and fix log

The first round addressed the production defects and missing tests. A second
round restored drafts on return to a conversation and corrected the browser
fixture to match TanStack's response format. Verification passed for the edited
paths. The two items below remain outside those checks.

| Risk | Location | Applied change |
| --- | --- | --- |
| R6 | routes/auth.tsx, lines 138–146 | Clear stale login errors and passwords on mode changes. |
| R6 | workspace.tsx, lines 59, 174 and 370–373, ChatPanel.tsx, lines 54–108 | Keep drafts separate, abort stale streams and avoid creating a chat after a failed session lookup. |
| R3 | MessageBody.tsx, line 16 and routes/api/chat.ts, line 133 | Share citation parsing so mixed groups keep their sources. |
| T5 | backend/tests, frontend/tests and tests/browser_smoke.py | Cover completion, failures, citations and session changes without writing live data. |
| R6 | routes/__root.tsx, line 38 | Accept unknown route errors to match TanStack's contract. |
| R4 | eslint.config.js, .prettierrc and auth-middleware.ts | Exclude generated artifacts, accept checkout line endings, format sources and remove the unused untyped context stub. |
| R3 | backend/groq.py, lines 102–120 and lib/chat-stream.ts | Require the provider and both chat consumers to see completion before treating an answer as finished. |

## Final health dashboard

Five frontend and three backend unit tests passed. Mobile authentication and
desktop chat passed in headless Chrome with simulated services. Type checking
and the production build passed. ESLint reported six warnings and zero errors.
The initial full lint run was stopped while processing generated output.
The source-only baseline showed formatting errors and two other lint errors.

Project-wide health remains unscored. The local Python environment lacked
fastembed, and the checks did not exercise live ingestion, retrieval or database
writes. The browser fixture depends on TanStack's development function identifiers.

## Residual items

**Warning R2 — Separate persistence operations.** In frontend/src/routes/api/chat.ts
lines 126–145, the assistant message is saved before citation rows. If the second
write fails, a reloaded answer may lack sources. Verify transaction support and
test rollback against an isolated MongoDB replica set before changing these writes.
The local tests cannot verify that deployment requirement.

**Suggestion R4 — Fast Refresh warnings.** The badge, button, form, navigation-menu,
sidebar and toggle modules export helpers alongside components. This can cause
full reloads during development. Separate shared helpers when editing their
consumers. The sweep preserved those public imports to avoid unrelated API changes.
