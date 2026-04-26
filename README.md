# CodeSphere

AI-powered code intelligence platform. Index any GitHub repository and get semantic search, auto-generated documentation, RAG-based chat, and AI pull request generation.

---

## Stack

| Layer      | Technology                            |
|------------|---------------------------------------|
| Frontend   | Next.js 14 (App Router), Tailwind CSS |
| API        | Fastify, Node.js, TypeScript          |
| Workers    | BullMQ, Redis                         |
| Database   | PostgreSQL 16 + pgvector              |
| Embeddings | OpenAI `text-embedding-3-small`       |
| LLM        | OpenAI `gpt-4o`                       |
| GitHub     | Octokit REST                          |
| Monorepo   | pnpm workspaces + Turborepo           |

---

## Prerequisites

- Node.js 20+
- pnpm 9+ (`npm install -g pnpm`)
- Docker + Docker Compose

---

## Setup

### 1. Clone and install

```bash
git clone <your-repo>
cd codesphere
pnpm install
```

### 2. Environment variables

```bash
cp .env.example .env
# Edit .env — at minimum set OPENAI_API_KEY
```

### 3. Start infrastructure

```bash
docker compose up -d
# Starts: PostgreSQL (port 5432), Redis (port 6379), Redis Commander (port 8081)
```

### 4. Run database migrations

```bash
pnpm db:generate    # Generate Prisma client
pnpm db:push        # Push schema to DB (dev)
```

### 5. Start all services

```bash
# In three separate terminals:

# Terminal 1 — API server (port 4000)
cd apps/api && pnpm dev

# Terminal 2 — Workers (BullMQ)
cd workers && pnpm dev

# Terminal 3 — Frontend (port 3000)
cd apps/web && pnpm dev
```

Then open http://localhost:3000.

---

## How it works

### Ingestion pipeline

1. User submits a GitHub URL via the frontend
2. API creates a `Repository` + `Job` record and enqueues a BullMQ job
3. Ingestion worker:
   - Fetches full file tree via GitHub Git Trees API (single request)
   - Downloads file contents in parallel (10 concurrent)
   - Chunks code by function/class boundaries (JS/TS/Python) or size-based fallback
   - Generates embeddings in batches via `text-embedding-3-small`
   - Stores chunks + vectors in PostgreSQL with pgvector
   - Creates HNSW index for fast ANN search
4. Frontend polls job progress via SSE and redirects when complete

### Search

- **Semantic**: pgvector cosine similarity against `text-embedding-3-small` embeddings
- **Keyword**: PostgreSQL full-text search with `tsvector`
- **Hybrid**: Reciprocal Rank Fusion (RRF) combining both, semantic weighted 70/30

---

## Project structure

```
codesphere/
├── apps/
│   ├── web/          # Next.js 14 frontend
│   └── api/          # Fastify REST API
├── packages/
│   ├── db/           # Prisma schema + client singleton
│   ├── ingestion/    # GitHub fetcher + code chunker
│   └── embeddings/   # OpenAI embedding service
├── workers/          # BullMQ job processors
├── scripts/
│   └── init.sql      # Postgres extensions init
└── docker-compose.yml
```

---

## API reference

| Method   | Endpoint                                 | Description               |
|----------|------------------------------------------|---------------------------|
| `POST`   | `/api/repos`                             | Submit repo for ingestion |
| `GET`    | `/api/repos`                             | List all repositories     |
| `GET`    | `/api/repos/:id`                         | Get repo details          |
| `GET`    | `/api/repos/:id/files`                   | List indexed files        |
| `DELETE` | `/api/repos/:id`                         | Remove repo               |
| `GET`    | `/api/jobs/:id`                          | Poll job status           |
| `GET`    | `/api/jobs/:id/stream`                   | SSE job progress stream   |
| `GET`    | `/api/search?query=...&repositoryId=...` | Search codebase           |

---

## Roadmap

- [x] Phase 1 — Ingestion + hybrid search
- [x] Phase 2 — AI documentation (file + function level)
- [x] Phase 3 — RAG chat with conversation memory
- [x] Phase 4 — Dependency graph visualization
- [ ] Phase 5 — AI pull request generator

---

## Cost estimate

For a medium repo (~500 files, ~2000 chunks):
- Embeddings: ~200k tokens × $0.02/1M = **~$0.004**
- Doc generation (Phase 2): ~50k tokens × $5/1M = **~$0.25**
- Chat (Phase 3): pay per query, ~$0.01–0.05 per conversation
