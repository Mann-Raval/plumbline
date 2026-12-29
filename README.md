# Plumbline

*A plumb line is a weighted string that shows whether something hangs true. Plumbline shows how your resume lines up with the job.*

Upload your resume and a job description. Get a match score, technical and behavioral questions with
guidance, your skill gaps, a day-by-day study plan, and a resume tailored to that job.

Built with React, Node.js/Express, MongoDB, Redis (BullMQ) and Google Gemini.

## How it works

```mermaid
flowchart LR
  B[Browser<br/>React] -->|/api| N[nginx]
  N --> A[API<br/>Express]
  A -->|users, reports| M[(MongoDB)]
  A -->|enqueue job| R[(Redis<br/>BullMQ)]
  A -.->|rate-limit counters| R
  R --> W[Worker]
  W -->|read / write report| M
  W -->|structured JSON| G[Gemini]
  A -->|resume HTML| P[Headless Chrome<br/>sandboxed]
```

1. `POST /api/interview` checks the input, extracts the PDF text, and saves the report as `queued`. It answers
   `202` straight away.
2. A worker picks the job up, calls Gemini (with retries), and saves the result as `completed` or `failed`.
3. The browser polls `GET /api/interview/report/:id` and shows progress until the report is ready.

A guided tour of the code, with experiments you can run, is in [`docs/HOW-IT-WORKS.md`](docs/HOW-IT-WORKS.md).

## Engineering decisions

| Problem | What I did |
|---|---|
| A report takes 20-60 s to generate; holding an HTTP request open that long is fragile | Background jobs with **BullMQ + Redis**. The API returns immediately; jobs survive restarts and can be spread over several workers (`--scale worker=3`) |
| The AI API is sometimes busy or returns malformed output | **Retry with exponential backoff and jitter**, only for errors that can succeed later (429, 5xx, timeouts, invalid JSON). Permanent errors fail at once with a user-friendly reason |
| AI calls cost money / quota | **Rate limits** (per user and per IP, counted in Redis so every server shares them), a **rolling 24 h report quota** per user, and a **global cap on AI calls per minute** in the worker |
| Same inputs submitted twice | **Content hash** of resume + job + self description: the existing report is returned instead of another AI call (per user, so no data is shared between accounts) |
| Resumes and job posts are untrusted text that can contain instructions | Inputs go in tagged data blocks, the model is told to treat them as data, and users cannot close the tags early (**prompt-injection hygiene**) |
| The AI writes HTML that is rendered by a browser | JavaScript off and **all network requests blocked** while rendering, so generated HTML cannot reach internal services. One shared browser, at most 2 pages at a time |
| Generated resume must not invent facts | The prompt allows only facts from the uploaded resume and self description |
| Config mistakes show up late | **Environment is validated at startup** with a readable list of problems |
| Access control | Every report query includes the owner; other users get `404`. Resume text and hashes are never sent to the browser. Login cookie is `HttpOnly`, `SameSite=Lax`, `Secure` in production. Same error for unknown email and wrong password |
| Operations | Structured logs with a request id (`pino`), `/health` (database, Redis, queue), graceful shutdown, Docker Compose, CI |

## Run it

**With Docker** (MongoDB, Redis, API, worker, frontend):

```bash
cp .env.example .env        # set JWT_SECRET and GOOGLE_GENAI_API_KEY
docker compose up --build   # open http://localhost:8080
```

**Without Docker:**

```bash
cd Backend  && cp .env.example .env && npm install && npm run dev      # needs MongoDB
cd frontend && npm install && npm run dev                              # http://localhost:5173
```

Redis is optional in development: without `REDIS_URL` the app uses an in-process queue and in-memory limits.
Set `REDIS_URL` to try the real queue.

## Deploy

**Free (no card):** the API serves the website, so one Render service plus a free MongoDB Atlas database is
enough. Step-by-step: [`docs/FREE-DEPLOY.md`](docs/FREE-DEPLOY.md). The service sleeps when idle and PDF
download is off, which is fine for a portfolio demo.

**Production on one server:** Caddy with automatic HTTPS in front of the API, a worker, MongoDB and Redis, with
only ports 80 and 443 open; nightly backups, log rotation, health checks. Guide:
[`docs/DEPLOY.md`](docs/DEPLOY.md).

```bash
cp .env.production.example .env     # fill in the secrets
docker compose -f docker-compose.prod.yml up -d --build
```

Both include a startup check that refuses unsafe production settings (short secrets, plain-http origins) and a
global daily cap (`GLOBAL_DAILY_REPORT_LIMIT`) that limits what anyone can spend, however many accounts they create.

**Live demo:** _add your link here_

## Tests

```bash
cd Backend
npm test                                                    # unit + API tests, no database needed (157 tests)
TEST_REDIS_URL=redis://127.0.0.1:6379/15 npm test           # also runs the real-Redis queue tests
```

- **Unit:** hashing, retry/backoff, AI error classification, validation, PDF reading, environment checks, the report processor, token and cost tracking, statistics, the evaluation harness.
- **API:** full flows with an in-memory database and a mocked AI: queueing, dedupe, quotas, burst limits, failures and retry, ownership checks, auth, security headers, CORS.
- **Integration (real Redis):** jobs run by BullMQ, retries inside a job, two workers sharing one queue with every job run exactly once, rate-limit counters shared between two app instances.

CI (GitHub Actions) runs all of it with a Redis service, and builds the frontend.

## Measuring quality and cost

Every report records the tokens it used (failed tries included) and, if you set the model's prices in
`.env`, its cost. Two commands turn that into numbers:

```bash
cd Backend
npm run eval        # runs 20 sample resume/job pairs x 3 repeats against the real model
npm run stats       # summarises the reports saved in MongoDB (last 30 days; --days 7, --json)
```

`npm run eval` uses the same retry and token-counting code as the background worker and needs no database.
It reports how often a valid report comes back (and how often on the first try), time per report (median,
95th percentile, slowest), tokens and cost per report, how much the score changes when the same input is run
again, and a rough sanity check: strong-fit pairs should score high, weak-fit pairs low. The full table is
written to `Backend/eval/results/latest.md`. Try `npm run eval:mock` first to see the output without an API key
(it uses a fake AI, and its numbers mean nothing).

**Results** (fill in after your own run; commit `latest.md`):

| Measure | Result (60 runs: 20 pairs × 3)|
|---|---|
| Valid report after retries / on the first try | 100% / 93.3% |
| Time per report: median / 95th percentile | 	4.3 s / 10.0 s |
| Cost per report | about $0.0045 |
| Score change on repeat runs (std. deviation) | 0.7 points on average, 5.8 worst |
| Sanity Check | 3 of 3 strong fits ≥ 65, 9 of 9 weak fits ≤ 40 |

## API

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/auth/register`, `/login`, `/logout` | Accounts (rate limited) |
| GET | `/api/auth/get-me` | Current user |
| POST | `/api/interview` | Queue a report (`resume` PDF, `jobDescription`, `selfDescription`, optional `force=true`) |
| GET | `/api/interview` | My reports |
| GET | `/api/interview/report/:id` | One report, including `status` |
| POST | `/api/interview/report/:id/retry` | Queue a failed report again |
| DELETE | `/api/interview/report/:id` | Delete a report |
| GET | `/api/interview/resume/pdf/:id` | Tailored resume as PDF |
| GET | `/health` | Database, Redis and queue status |

## Configuration

See [`Backend/.env.example`](Backend/.env.example) for every setting and its default.

## Known limits and next steps

- Scanned (image-only) PDFs are rejected; there is no OCR.
- Resume PDFs are generated on request and not cached yet.
- Planned: mock interview mode with scored answers, an evaluation script that measures latency, cost and
  score stability across a set of sample resumes, and roadmap progress tracking.
