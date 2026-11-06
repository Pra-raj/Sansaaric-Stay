# Sansaaric Stay — Backend

Django + pgvector RAG backend for the Sansaaric Stay assistant. Upload documents
(PDF / DOCX / TXT / Markdown / CSV / Excel), train them into embeddings, and get
grounded, cited answers via a Groq LLM with Cohere reranking.

## Architecture at a glance

```
upload (admin app) ──►  document_ingestion  ──► chunks + embeddings (pgvector)
                        │
chat (web + API)   ──►  retrieve: hybrid (pgvector + full-text) search
                        ├─ reformulate question (LLM, if history)
                        ├─ embed query (all-MiniLM-L6-v2)
                        ├─ hybrid search ──► RRF fusion ──► Cohere rerank
                        └─ answer: Groq LLM with numbered sources + citations
```

- **Database:** Supabase PostgreSQL with the `pgvector` extension.
- **Storage:** Supabase S3-compatible bucket (`document`), wired through `django-storages`.
- **Worker:** document training runs in an **in-process polling worker inside
  every served web process** (disable with `INGESTION_EMBEDDED_WORKER=0`), or in
  a dedicated `python manage.py trainworker` process. Workers claim documents
  atomically (`FOR UPDATE SKIP LOCKED`) with a crash-safe heartbeat — no
  Celery/qcluster/broker required. A crashed worker's orphaned `processing`
  documents are reclaimed once their heartbeat goes stale.
- **Models:** `ReferenceDocument` + `Chunk` (embedding `vector(384)`, HNSW index, full-text index), `Conversation` + `Message` (with citations).

---

## Prerequisites

- Python **3.11+** (`.python-version` pins 3.11)
- A Supabase project with:
  - Postgres + **pgvector** enabled
  - An S3-compatible storage bucket (name defaults to `document`)
  - API keys for S3 (project-level storage keys)
- API keys for **Groq** and **Cohere**
- System libraries for document parsing:

```bash
# Debian / Ubuntu
sudo apt-get install -y libmagic1 poppler-utils tesseract-ocr
```

## 1. Environment variables

Copy the example file and fill in your values:

```bash
cp .env.example .env
```

| Variable | Required | Description |
|---|---|---|
| `DJANGO_SECRET_KEY` | yes | Django secret key |
| `DJANGO_DEBUG` | no | `true` for dev (default) |
| `DJANGO_ALLOWED_HOSTS` | no | Comma-separated hosts (default `localhost,127.0.0.1`) |
| `SUPABASE_DB_HOST` | yes | Supabase Postgres host (e.g. `db.<ref>.supabase.co`) |
| `SUPABASE_DB_PORT` | no | Default `5432` |
| `SUPABASE_DB_NAME` | no | Default `postgres` |
| `SUPABASE_DB_USER` | yes | DB user |
| `SUPABASE_DB_PASSWORD` | yes | DB password |
| `SUPABASE_DB_SSLMODE` | no | `require` (default, Supabase). Use `prefer`/`disable` for local/CI test DBs |
| `SUPABASE_S3_ENDPOINT` | yes | S3-compatible endpoint |
| `SUPABASE_S3_ACCESS_KEY` | yes | Storage access key |
| `SUPABASE_S3_SECRET_KEY` | yes | Storage secret key |
| `SUPABASE_S3_BUCKET` | no | Bucket name (default `document`) |
| `SUPABASE_S3_REGION` | no | Default `us-east-1` |
| `GROQ_API_KEY` | yes | Groq LLM provider |
| `COHERE_API_KEY` | no | Enables reranking if present (skipped otherwise) |
| `CHAT_AGENT_ENABLED` | no | `1` (default): chat answers run through the tool-calling agent (live hotel inventory + trained docs); `0` serves the legacy doc-only RAG path |
| `CHAT_AGENT_BOOKINGS` | no | `1` (default): signed-in guests can ask the agent about their own bookings; `0` hides that tool |
| `MAX_UPLOAD_SIZE_MB` | no | Per-file upload cap for documents (default `50`) |

## 2. Install dependencies

```bash
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

> `sentence-transformers`, `torch`, and `unstructured` are heavy — the first
> install can take several minutes. These are imported lazily so the dev server
> still starts quickly.

## 3. Apply migrations

```bash
python manage.py migrate
```

## 4. Create a staff/admin user

```bash
python manage.py createsuperuser
```

## 5. Run the dev server

```bash
python manage.py runserver
```

The server is available at http://127.0.0.1:8000.

> **Document training runs automatically.** Every served web process starts an
> in-process ingestion worker, so uploads are parsed, chunked, embedded and
> stored in the vector DB without any extra step. Set
> `INGESTION_EMBEDDED_WORKER=0` to disable when a dedicated
> `python manage.py trainworker` process is running instead.

---

## URLs

| Path | Description | Access |
|---|---|---|
| `/` | Chat page | anyone |
| `/api/chat` | Non-streaming answer (POST JSON) | anyone |
| `/api/chat/stream` | SSE-streamed answer (POST JSON) | anyone |
| `/api/recommendations` | Personalized (or popularity) hotel picks | anyone |
| `/api/recommendations/similar/<id>` | Similar stays for a hotel | anyone |
| `/api/events` | Batched behavioural tracking events (POST) | anyone, throttled |
| `/healthz` | Liveness probe (checks DB connectivity) | anyone |
| `/admin/` | Django admin | staff |
| `/accounts/login/` | Login | — |
| `/api/auth/signup` | Create a (local or Supabase) account | anyone |
| `/api/auth/login` | Exchange email/password for a session | anyone |
| `/api/auth/refresh` | Refresh a session | anyone |
| `/api/auth/logout` | End the current session | Bearer token |
| `/api/auth/me` | Current (synced) user | Bearer token |

### Recommendations

Hybrid recommender (docs/DESIGN-RECOMMENDATIONS.md is the full spec). Signals
combine *learned* layers — nightly item–item co-occurrence from bookings,
reviews and tracked behaviour, plus a 30-day CTR aggregate — with the
*rule-based* core kept from the previous engine (Bayesian rating, recency
decay, geo/price/quality similarity). Personalization ramps in with user
history; cold start falls back to quality + popularity honestly labelled as
`popular`.

Event tracking: the frontend beacons `impression`/`view`/`click`/`search`/
`save`/`unsave` (hotel `item_type`; reels phase-2 registers its own) to:

```
POST /api/events
{"events": [{"id": "<uuid>", "item_type": "hotel", "item_id": "42",
             "action": "click", "context": {"source_surface": "home"}, ...}]}
```

- Anonymous callers send an `X-Anon-Key` header (a stable localStorage uuid the
  browser generates; the same key must be reused by the same device). Calls are
  idempotent by event `id`.
- Batches are capped at `RECO.MAX_BATCH` (50); exceeding → 400. Two
  throttle buckets (per user, per anonymous IP) → 429.
- With Redis configured (`RECO.REDIS_URL`) events buffer there and the
  `reco_worker` drains them into `recommendations_trackingevent`; when Redis
  is down events insert straight into Postgres — lost events are worse than a
  slow POST.

Admin: **Item overrides** (boost/demote a hotel, clamped −1…+1, with a
mandatory reason) take effect immediately; **metric snapshots** show the
nightly first-touch-attributed conversion/CTR per surface — the north-star
booking-conversion report.

`GET /api/recommendations` — personalized picks for a signed-in user, quality +
popularity (with CTR evidence) for anonymous callers:

```
/api/recommendations?limit=8&exclude=3,7&check_in=2026-11-01&check_out=2026-11-05&guests=2
```

| Param | Default | Notes |
|---|---|---|
| `limit` | 8 | clamped to `MAX_LIMIT` (50); non-integer or `< 1` → 400 |
| `exclude` | — | comma-separated hotel ids to drop |
| `check_in` / `check_out` | — | ISO dates; both or neither → else 400 |
| `guests` | — | positive int; requires both dates → else 400 |

```json
{
  "strategy": "personalized",
  "cold_start": false,
  "results": [ /* HotelSummarySerializer */ ]
}
```

`strategy` is `personalized` only once a user has enough history for
collaborative signals to count; during cold start it reports `popular`, so a
client can label the section honestly instead of asserting a personalization it
did not receive.

`GET /api/recommendations/similar/<hotel_id>` — related stays by co-stay
evidence and content fit. 404s when the seed hotel is not visible to the
caller, and never includes the seed in its own results.

`GET /api/hotels?sort=recommended` — re-ranks the hotel list. Ranking happens
before pagination so `count` and page boundaries stay consistent. `sort=rating`
and `sort=price` are also accepted; unknown values fall back to newest first.

Notes:

- **Ratings are computed live** from `Review`, not read from
  `Hotel.avg_rating`. That denormalized field is not maintained by any signal
  in this codebase and is only consulted as a fallback for hotels with zero
  reviews.
- **Availability/sold-out is intentionally ignored** (client decision R5):
  the candidate pool keeps rankable properties regardless of booked-out
  status; only existence filtering (`room_count > 0`) applies.
- Results are cached in Redis (`reco:results:*`, `RECO.RESULTS_TTL_SECONDS`,
  default 300) keyed on the caller's identity, so owners and staff never have
  their own draft properties cached for anonymous callers. No Redis →
  every request recomputes (and this deployment is small enough for that to
  be one annotated SQL pass).

### Chat API

`POST /api/chat` — full answer as JSON:

```json
{"message": "What is the return policy?", "conversation_id": 1}
```

```json
{
  "conversation_id": 1,
  "answer": "...",
  "citations": [{"source": "...", "title": "...", "page": 2, "text": "..."}]
}
```

`POST /api/chat/stream` — SSE events (`text/event-stream` via `fetch`):

```
data: {"type": "token", "text": "The"} 
data: {"type": "token", "text": " policy..."}
data: {"type": "done", "answer": "...", "citations": [...]}
```

All POSTs use JSON bodies that include the message and an optional
`conversation_id` to continue a thread. anonymous/authenticated identities are
throttled to 12 chats/minute (DB-backed, returns `429`); messages over
4,000 characters are rejected.

History-free questions (first turn of a thread, FAQ-style) are served from a
process-local answer cache (30-minute TTL) to cut LLM spend; follow-up turns
bypass it automatically.

### Chat agent

The `/api/chat` (and `/api/chat/stream`) answer path runs a tool-calling agent
(`chat/agent.py`, full spec in `docs/DESIGN-AGENT.md`) on top of the existing
pipeline. Deterministic intents (greetings, thanks, booking nudges) still
short-circuit before any LLM call; everything else goes through the agent:

```
guest question ─► injection screen ─► Groq tool loop
                                        ├─ search_hotels           (published inventory)
                                        ├─ get_hotel_details
                                        ├─ check_availability      (date math vs bookings)
                                        ├─ search_knowledge_base   (existing doc-RAG)
                                        └─ get_my_bookings         (signed-in guests only)
                                     ─► output guardrails (markdown strip,
                                        rate cross-check, length clamp)
                                     ─► answer + citations
```

- Anonymous guests get the public tools only; identity is bound server-side
  (the model can never address another account's bookings).
- Signed-in guests additionally get `get_my_bookings` when
  `CHAT_AGENT_BOOKINGS=1`.
- Any tool-provider failure falls back to the legacy doc-RAG answer
  automatically (and the agent disables itself for the process after a
  permanent provider error).
- `CHAT_AGENT_ENABLED=0` returns the whole answer path to the previous
  doc-only behavior, byte-identical.
- Live-inventory answers are intentionally not cached (stale prices are worse
  than an extra LLM call); history-free legacy answers keep the cache.

## Training documents

Documents are managed through the admin app's **Documents** area (staff-only).
Upload one or more files (max one per document; supported types: `pdf`,
`docx`, `txt`, `md`, `csv`, `xlsx`, `xls`). The document is queued and trained
in the background by the dedicated `trainworker`; status lifecycle:
`pending → processing → ready` (or `failed`).

Failed documents expose the error message in the UI; the **Re-train** button
re-runs the pipeline. Downloads are only queryable once status is `ready`.

## Docker

The included `Dockerfile` runs the app with **gunicorn** and installs the
document-parsing system libraries. To run everything (backend + frontend +
training worker) from the repository root:

```bash
docker compose up --build
```

This mounts `./backend` into the container, applies migrations on start, and
runs the dev server on port 8000 plus a dedicated `trainworker` container (the
web service explicitly disables its in-process worker so the dedicated one is
the only trainer), a `reco-worker` container for recommendation training, and
a Redis service for the event buffer + caches (`REDIS_URL` is wired in
compose; see `.env.example` for the standalone value). The containers read `./backend/.env`. The backend service
has a `/healthz` health-check wired into `docker compose`.

For production the `Dockerfile` runs **gunicorn** (2 workers × 8 threads, 120s
timeout — overridable via `GUNICORN_WORKERS`/`GUNICORN_THREADS`/
`GUNICORN_TIMEOUT`/`GUNICORN_GRACEFUL_TIMEOUT`) with `collectstatic` on boot;
each gunicorn worker starts an in-process ingestion poller, so uploads train
automatically in a single-container deployment. Static files are served by
**WhiteNoise** (`CompressedManifest`), so no nginx is required for a
single-container deployment.

## Tests

The suite covers the chat API (validation, rate limiting, cache, streaming,
history pairing), document ingestion (cleaning, tables, loaders, chunking,
upload limits, worker claim/staleness), auth (signup/login/refresh/logout,
password rules, throttle, JWT decode), and recommendations (scoring maths,
affinity min-max/negative-collapse, cold-start labelling, event intake
validation and idempotency, contract shapes, nightly training/attribution
 maths, and `sort=recommended`). DB-backed tests need Postgres with
pgvector; unit tests run against a plain local install.

```bash
# against a local pgvector Postgres (e.g. via docker):
docker run -d --name test-pg -e POSTGRES_PASSWORD=postgres \
  -p 5432:5432 pgvector/pgvector:pg16

SUPABASE_DB_HOST=127.0.0.1 SUPABASE_DB_PORT=5432 \
SUPABASE_DB_USER=postgres SUPABASE_DB_PASSWORD=postgres \
SUPABASE_DB_SSLMODE=prefer python manage.py test chat document_ingestion auth recommendations
```

Run the gate locally (no CI is configured): the command above for the
documented apps, or `python manage.py test` for the full suite.

## Project layout

```
backend/
├── chat/                    # chat page, API views, RAG retrieval + answer pipeline
├── config/                  # Django project (settings, urls, wsgi/asgi)
├── document_ingestion/      # documents admin UI, models, parsing/chunking/embedding
│   └── ingestion/
│       ├── loaders.py       # pdf/docx via unstructured; txt/md/csv/excel → text
│       ├── chunking.py      # split elements into chunks
│       ├── embedding.py     # lazy sentence-transformers wrapper (all-MiniLM-L6-v2)
│       ├── pipeline.py      # run_training orchestration
│       └── automation.py    # in-process background worker + startup sweep
├── recommendations/         # hotel ranking (no models, no migrations)
│   ├── models.py            # TrackingEvent, ItemOverride, MetricSnapshot (+ migration)
│   ├── events.py            # Redis event buffer + Postgres fallback, throttling
│   ├── features.py          # per-hotel features (Bayesian rating) + Redis cache
│   ├── engines.py           # profiles, context score, co-occurrence affinity, rank/similar
│   ├── serializers.py       # RecommendationParams parsing + response envelope
│   ├── training.py          # buffer drain, nightly cooc/CTR/metrics builds
│   ├── registry.py          # item-type/action contract (reels plug in here)
│   ├── views.py, urls.py    # ranking endpoints + POST /api/events
│   └── management/commands/reco_worker.py
├── templates/               # shared base.html, auth templates
├── manage.py
└── requirements.txt
```

## Troubleshooting

- **Dev server takes forever to start** — first boot loads torch/unstructured
  only when first needed; subsequent startups are fast. Never remove the lazy
  imports in `embedding.py` / `loaders.py` / `chat/services.py`.
- **Document stuck on `processing`** — the worker refreshes a heartbeat while
  training; if the worker is killed mid-run the document is reclaimed once its
  heartbeat goes stale (about 2 minutes). Just wait or restart the worker and
  the document resumes automatically.
- **DB migrated under the old `documents` app name** — tables were renamed to
  `document_ingestion_*` and the `document_ingestion` migrations recorded as
  applied. If you ever need to rebuild from scratch:
  drop the `document_ingestion_*` tables and rerun `python manage.py migrate`.