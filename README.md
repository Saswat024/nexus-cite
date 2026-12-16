# Nexus Cite (Atlas) — Grounded Research Assistant

Nexus Cite is a production-grade, retrieval-augmented research assistant designed for querying academic papers, documentation, and large research corpora. It features hybrid dense + lexical retrieval, cross-encoder reranking, and citation-grounded streaming generation.

---

## Architecture Overview

The TanStack Start server owns authentication, files, conversation history and
citation references. The FastAPI service owns document indexing, retrieval and
generation. See the [architecture audit](docs/BROOKS-REPORT.md) for the dependency
graph and failure cases.

- `frontend/src/integrations/auth/` handles browser sessions, credentials and middleware.
- `frontend/src/integrations/mongodb/` separates chat persistence from document and GridFS operations.
- `frontend/src/lib/chat-response.ts` relays server-sent events and acknowledges completed answers after storage.
- `backend/server.py` exports the ASGI app. `backend/api.py` owns HTTP and event framing.
- `backend/ingestion.py` prepares chunks and embeddings. `backend/retrieval.py` selects passages and assigns source numbers.
- `backend/qdrant.py` manages the vector index. An incompatible index requires an explicit migration.
- `backend/Dockerfile` and `render.yaml` define the backend deployment.

## Key Capabilities

- **Dense Embeddings**: `sentence-transformers/all-MiniLM-L6-v2` (384 dimensions via local FastEmbed).
- **Lexical Sparse Vectors**: BM25-style term-frequency vectors combined with dense vectors using Reciprocal Rank Fusion (RRF).
- **Cross-Encoder Reranker**: BAAI BGE Reranker v2 M3 for deep relevance sorting of top candidate chunks.
- **Strict Grounding**: Citations extracted directly from verified document chunks and displayed with interactive inline badges.
- **Native MongoDB Storage**: Raw documents saved directly in MongoDB Atlas GridFS; user accounts, sessions, and messages persisted in MongoDB collections.
- **Batch Management**: Dedicated "Delete All Documents" modal that purges GridFS binaries, MongoDB metadata, and Qdrant vector points in separate operations.

---

## Regression checks

### End-to-end browser test

Install the backend and frontend dependencies and have `mongod` and Node on
your PATH. From the repository root in the backend Python environment, run

```bash
python -m pip install playwright "qdrant-client>=1.16,<2"
python -m playwright install chromium
python tests/run_e2e.py
```

The runner owns temporary MongoDB, FastAPI and Vite processes on loopback ports
27917, 18917 and 15917. It uses an in-memory Qdrant index and real FastEmbed
vectors. The first run may download the MiniLM model. Local reranking and
generation fixtures make the expected answer and cited source deterministic.
The browser exercises account creation, uploads, document filtering, chat,
mobile citation navigation, deletion and sign-in. Set `CHROME_CHANNEL=chrome`
to run against an installed Chrome browser.

### Focused checks

From `frontend/`, run `npm test` with Node 22.13+ for the streaming and citation tests.
Use `npm run typecheck`, `npm run lint`, and `npm run build` to verify the frontend.

From the repository root with the backend dependencies installed, run
`python -m unittest discover -s backend/tests`. The HTTP tests use in-process
ASGI requests and simulated provider responses.

To run storage integration tests, point `TEST_MONGO_PORT` at a disposable local
MongoDB instance and run `node --experimental-strip-types --test tests/storage.integration.mjs`
from `frontend/`. The test creates a unique database on loopback and drops it after
the run. It ignores the normal application database settings.

For the browser smoke test, install Python Playwright and run
`python -m playwright install chromium`. Start the frontend with
`npm run dev -- --host 127.0.0.1 --port 5197 --strictPort` from `frontend/`.
In a second terminal at the project root, run `python tests/browser_smoke.py`.
The test uses the development server's function names and intercepts authentication,
workspace data and chat requests. Set `CHROME_CHANNEL=chrome` to use installed Chrome.

## Local Development

### 1. Prerequisites
- **Python 3.11+**
- **Node.js 20+** and **npm**
- **MongoDB Atlas** cluster
- **Qdrant Cloud** cluster
- API keys for **Groq** and **Hugging Face**

---

### 2. Backend Setup (FastAPI RAG Engine)
```bash
cd backend
python -m venv .venv
source .venv/bin/activate  # On Windows: .venv\Scripts\activate
pip install -r requirements.txt
```

Create `backend/.env`:
```env
GROQ_API_KEY=your_groq_api_key
HUGGINGFACE_API_KEY=your_huggingface_api_key
QDRANT_URL=https://your-cluster.qdrant.io:6333
QDRANT_API_KEY=your_qdrant_api_key
MONGODB_URI=mongodb+srv://username:password@cluster.mongodb.net/?retryWrites=true&w=majority
MONGODB_DB_NAME=nexus_cite
```

Run the backend development server:
```bash
python -m uvicorn server:app --port 8000 --reload
```
- Health Check: `http://127.0.0.1:8000/health`
- Interactive API Docs: `http://127.0.0.1:8000/docs`

---

### 3. Frontend Setup (TanStack Start & React 19)
```bash
cd frontend
npm install
```

Create `frontend/.env`:
```env
MONGODB_URI=mongodb+srv://username:password@cluster.mongodb.net/?retryWrites=true&w=majority
MONGODB_DB_NAME=nexus_cite
JWT_SECRET=your_secure_jwt_secret_key_here
PYTHON_RAG_URL=http://127.0.0.1:8000
```

Start the frontend development server:
```bash
npm run dev
```
Use the local URL printed by Vite. If port 8000 is busy, start Uvicorn on another port and set `PYTHON_RAG_URL` to match before starting Vite.

---

## Production Deployment

### Backend on Render (Docker)
1. In [Render Dashboard](https://dashboard.render.com), click **New +** &rarr; **Web Service**.
2. Connect your GitHub repository.
3. Configure the service:
   - **Root Directory**: `backend`
   - **Runtime**: `Docker`
   - **Health Check Path**: `/health`
4. Set Environment Variables:
   - `GROQ_API_KEY`
   - `HUGGINGFACE_API_KEY`
   - `QDRANT_URL`
   - `QDRANT_API_KEY`
   - `MONGODB_URI`
   - `MONGODB_DB_NAME`
5. Copy the deployed backend URL (e.g., `https://nexus-cite-backend.onrender.com`).

> **Note**: In your MongoDB Atlas Network Access settings, ensure `0.0.0.0/0` is added to allow connections from Render's dynamic IP ranges.

### Frontend on Vercel
1. In [Vercel Dashboard](https://vercel.com), click **Add New...** &rarr; **Project**.
2. Import your GitHub repository.
3. Configure settings:
   - **Root Directory**: `frontend`
   - **Framework Preset**: `Other` (or `Vite`)
   - **Build Command**: `npm run build`
   - **Output Directory**: (leave empty / auto-detected `.vercel/output`)
4. Set Environment Variables:
   - `PYTHON_RAG_URL`: Your Render backend URL (e.g. `https://nexus-cite-backend.onrender.com`)
   - `MONGODB_URI`: Your MongoDB Atlas URI
   - `MONGODB_DB_NAME`: `nexus_cite`
   - `JWT_SECRET`: A secure random string
5. Click **Deploy**.
