# LeadFlow Automation

Lead management and recovery automation system. It collects leads, stores and de-duplicates them, hands lead events to n8n for workflow automation, scores each lead with AI, and sends AI-written follow-up emails to leads nobody has contacted yet.

## Status

| Phase | Scope | State |
|---|---|---|
| 1 | Infrastructure: MongoDB + n8n in Docker | Done |
| 2 | Backend foundation (Express) | Done |
| 3 | Lead model and duplicate policy | Done |
| 4 | Lead REST APIs | Done |
| 5 | n8n integration via MongoDB outbox | Done |
| 6 | AI lead scoring + automatic follow-ups (OpenAI) | Done (tested against a fake OpenAI server; the real account has no credits yet) |

## Architecture

```
Lead sources → Express API → validation + duplicate check → MongoDB
                                                  │
                                       outbox (automation events)
                                                  │
                         dispatcher with retries ─┬→ lead.created   → n8n webhook → "new lead" email to sales
                                                  ├→ lead.score     → OpenAI → score saved on the lead
                                                  └→ lead.follow_up → OpenAI writes it → email to the lead (later)
```

The backend owns business logic and data, including AI scoring and follow-ups. n8n only orchestrates optional workflows and integrations. A lead is saved even when n8n is down; its event waits in the outbox and is delivered later.

## Project structure

```
leadflow-automation/
├── backend/                 Express API (Node.js, ES modules)
│   ├── src/
│   ├── package.json
│   └── .env.example
├── docker/
│   └── mongo-init/          Runs once on an empty DB volume: creates the app user
├── n8n/
│   ├── workflows/lead-created.json   "LeadFlow - New Lead Trigger" workflow
│   └── setup.sh             Imports the workflow and credential into the n8n container
├── postman/                 Postman collection + local environment
├── docker-compose.yml       MongoDB + n8n + Mailpit
├── .env.example             Compose settings and secrets template
└── README.md
```

## Prerequisites

- Docker with Docker Compose v2 (`docker compose version`)
- Node.js 20.6 or newer (for `--env-file`)
- Optional: `mongosh` on the host, for the verification commands below

## Local setup

### 1. Create the environment files

```bash
cp .env.example .env
cp backend/.env.example backend/.env
```

Fill in every `change-me` value. Generate secrets with:

```bash
openssl rand -hex 32
```

- Set `MONGO_APP_PASSWORD` in `.env`, and use the same password in `MONGODB_URI` in `backend/.env`.
- Set the port in `MONGODB_URI` to `MONGO_HOST_PORT`.
- Choose `N8N_ENCRYPTION_KEY` once and keep it. If you change it later, n8n can no longer decrypt the credentials it has stored.

Both `.env` files are gitignored. Never commit them.

### 2. Ports

| Service | Default host port | `.env` variable |
|---|---|---|
| MongoDB | 27017 | `MONGO_HOST_PORT` |
| n8n | 5678 | `N8N_HOST_PORT` |
| Mailpit inbox (test emails) | 8025 | `MAILPIT_UI_PORT` |
| Mailpit SMTP (backend sends follow-ups here) | 1025 | `MAILPIT_SMTP_PORT` |
| Backend | 5000 | `PORT` in `backend/.env` |

If something else on your machine already uses a port, change the variable. On the current dev machine a system MongoDB and another n8n already occupy those ports, so its `.env` uses **27018** and **5679**.

All containers listen on `127.0.0.1` only, so nothing on the network can reach them.

### 3. Start the infrastructure

```bash
docker compose up -d
docker compose ps        # wait until both show (healthy)
```

On first start, MongoDB runs `docker/mongo-init/01-create-app-user.js`. The script creates `MONGO_APP_USERNAME` with `readWrite` on `MONGO_APP_DB` and no other permissions. The backend always connects as this user, never as root.

### 4. Verify

MongoDB, connecting as the app user with the backend's connection string:

```bash
mongosh "$(grep ^MONGODB_URI backend/.env | cut -d= -f2-)" --eval 'db.runCommand({ ping: 1 })'
# → { ok: 1 }
```

Without `mongosh` on the host:

```bash
docker exec leadflow-mongodb mongosh --quiet --eval 'db.adminCommand("ping")'
```

n8n:

```bash
curl http://localhost:5679/healthz     # use your N8N_HOST_PORT
# → {"status":"ok"}
```

Open `http://localhost:5679` in a browser. The first time, n8n asks you to create an owner account.

## Backend

The backend is plain Express 5 with as few dependencies as possible: `express`, `mongoose`, `zod` and `nodemailer`. OpenAI is called with plain `fetch`, no SDK. Environment variables are loaded with Node's built-in `--env-file`, and development restarts use `--watch`. No `dotenv`, no `nodemon`.

### Run

The infrastructure must be running first.

```bash
cd backend
npm install
npm run dev      # restarts on file changes
npm start        # no restart on changes
```

```bash
curl http://localhost:5000/api/health
```

The health check returns `200` with `"database": "up"`, or `503` with `"status": "degraded"` when MongoDB can't be reached. When MongoDB comes back, the API reconnects by itself.

### Layout

```
backend/src/
├── config/
│   ├── env.js                  Reads and checks environment variables
│   └── database.js             Connects to, disconnects from and pings MongoDB
├── middleware/
│   ├── logger.middleware.js    One log line per request: METHOD URL STATUS TIME
│   ├── validation.middleware.js  validate({ body, query, params }) with Zod schemas
│   └── error.middleware.js     AppError, 404 handler, central error handler
├── models/
│   ├── Lead.js                 Lead schema, allowed values, indexes, aiScore, followUps
│   └── AutomationEvent.js      Outbox / job queue
├── validators/
│   └── lead.validator.js       Zod schemas and email/phone normalization
├── services/
│   ├── lead.service.js         Duplicate check, create, list, get and update
│   ├── automation.service.js   Outbox: creates jobs, dispatcher, retries, one handler per job type
│   ├── ai.service.js           OpenAI calls and prompts (scoring, follow-up writing)
│   └── mail.service.js         Sends email over SMTP (Mailpit locally)
├── controllers/
│   └── lead.controller.js      HTTP in/out only; calls the service
├── routes/
│   ├── health.routes.js
│   ├── automation.routes.js    List and retry outbox events
│   └── lead.routes.js          URL → validate() → controller
├── app.js                      Builds the Express app (middleware + routes)
└── server.js                   Starts the app, handles graceful shutdown
```

Each request flows `route → validate() → controller → service → model`. Errors thrown anywhere, including in async code, reach `error.middleware.js`.

### Error format

Every error response has the same shape:

```json
{ "error": { "code": "VALIDATION_ERROR", "message": "Request validation failed",
             "details": [{ "field": "email", "message": "Invalid email address" }] } }
```

| Situation | Status | `code` |
|---|---|---|
| Zod or Mongoose validation failure | 400 | `VALIDATION_ERROR` |
| Malformed JSON body | 400 | `INVALID_JSON` |
| Invalid ObjectId | 400 | `INVALID_ID` |
| Unknown route | 404 | `NOT_FOUND` |
| Unique index violation | 409 | `CONFLICT` |
| Body over 100 KB | 413 | `PAYLOAD_TOO_LARGE` |
| Anything else | 500 | `INTERNAL_ERROR` (message hidden when `NODE_ENV=production`) |

For expected errors, throw `new AppError(status, code, message)`.

### Leads

Rules live in three files:
- `models/Lead.js`: the schema, the allowed values and the indexes
- `validators/lead.validator.js`: what the API accepts, and how values are cleaned up
- `services/lead.service.js`: the duplicate check and database access

| Field | Rules |
|---|---|
| `name` | Required, at most 200 characters |
| `email` / `phone` | At least one is required. Email is trimmed and lowercased. Phone has spaces, dashes, dots and brackets removed and must be international format (`+971501234567`) |
| `source` | Required: `WEBSITE` `FACEBOOK` `INSTAGRAM` `GOOGLE_ADS` `WHATSAPP` `REFERRAL` `MANUAL` `OTHER` |
| `status` | `NEW` (default) `QUALIFIED` `CONTACTED` `FOLLOW_UP` `CONVERTED` `LOST` |
| `priority` | `LOW` `MEDIUM` (default) `HIGH` |
| `budget` | Number of 0 or more |
| `businessType`, `requirements`, `assignedTo`, `lastContactedAt` | Optional. `lastContactedAt` = last time a *person* contacted the lead; setting it stops automatic follow-ups |
| `aiScore`, `followUps` | Read-only, filled in by the AI jobs (see [AI scoring and follow-ups](#ai-scoring-and-follow-ups)) |

The API rejects unknown fields, so a typo such as `emial` comes back as an error instead of being silently dropped.

**Duplicate policy:** a new lead is rejected with `409 DUPLICATE_LEAD` when a lead with the same email **or** phone was created within the last `DUPLICATE_WINDOW_HOURS` (default 24, set in `backend/.env`; `0` turns the check off). The response includes `existingLeadId`. An inquiry from the same person after the window is saved as a new lead. Known limit: two identical requests arriving at the same instant can both get through.

### API

Base URL: `http://localhost:5000/api`. Successful responses wrap the result in `data`. Errors use the format in [Error format](#error-format).

| Method | Path | Body / query | Success |
|---|---|---|---|
| `GET` | `/health` | | `200` (`503` when the DB is down) |
| `POST` | `/leads` | lead fields | `201 { data: lead }` |
| `GET` | `/leads` | `page`, `limit` (≤100, default 20), `status`, `priority`, `source`, `aiLabel` (`HOT` `WARM` `COLD`), `search`, `sort` (`newest` default, or `score`) | `200 { data: [...], pagination }` |
| `GET` | `/leads/:id` | | `200 { data: lead }` |
| `PATCH` | `/leads/:id` | any of: `name` `email` `phone` `source` `businessType` `requirements` `budget` `priority` `assignedTo` `lastContactedAt` | `200 { data: lead }` |
| `PATCH` | `/leads/:id/status` | `{ "status": "CONTACTED" }` | `200 { data: lead }` |
| `POST` | `/leads/:id/score` | | `202 { data: event }` queues a new AI score (`409 AI_DISABLED` without an OpenAI key) |
| `GET` | `/automation-events` | `page`, `limit`, `status`, `leadId` | `200 { data: [...], pagination }` |
| `POST` | `/automation-events/:eventId/retry` | | `200` (FAILED events only, else `409 NOT_RETRYABLE`) |

`search` matches part of the name, email or phone and ignores upper/lower case. List results are newest first.

```bash
# Create
curl -X POST http://localhost:5000/api/leads -H 'Content-Type: application/json' -d '{
  "name": "John Smith", "email": "john@example.com", "phone": "+1234567890",
  "source": "WEBSITE", "businessType": "REAL_ESTATE",
  "requirements": "Looking for a residential property", "budget": 250000 }'

# List, filter, search
curl 'http://localhost:5000/api/leads?page=1&limit=10'
curl 'http://localhost:5000/api/leads?status=NEW&source=WEBSITE'
curl 'http://localhost:5000/api/leads?search=john'
curl 'http://localhost:5000/api/leads?aiLabel=HOT&sort=score'     # hottest leads first

# Get, update, change status
curl http://localhost:5000/api/leads/<id>
curl -X PATCH http://localhost:5000/api/leads/<id> -H 'Content-Type: application/json' \
  -d '{"assignedTo": "sara", "lastContactedAt": "2026-11-28T10:30:00Z"}'
curl -X PATCH http://localhost:5000/api/leads/<id>/status -H 'Content-Type: application/json' \
  -d '{"status": "CONTACTED"}'

# Score again with AI (e.g. after editing the requirements)
curl -X POST http://localhost:5000/api/leads/<id>/score
```

#### Test console (browser)

With the backend running, open **http://localhost:5000/**. It's a single HTML page (`backend/public/index.html`, plain JavaScript, no build step) for trying the API by hand:
- create leads, with a "Fill sample" button that generates a unique email and phone
- list, search and filter leads, and page through them
- open a lead to change its status, assignee, priority, budget and requirements
- see its AI score (HOT/WARM/COLD with the reason), re-score it, and read the follow-up emails sent to it
- filter by AI label and sort by score
- watch its jobs (n8n delivery, AI score, follow-ups) go from PENDING to DELIVERED with a result note (refreshes every 5s), and retry FAILED ones

The page is served only when `NODE_ENV` isn't `production`. It's a testing aid, not the planned Next.js dashboard.

#### Postman

Import `postman/LeadFlow.postman_collection.json` and `postman/LeadFlow-Local.postman_environment.json`, then select the **LeadFlow Local** environment. Run the requests from top to bottom: "Create lead" saves `leadId` for the requests after it, and each run uses a fresh email and phone, so you can rerun it as often as you like. To run the whole collection from the terminal with its checks:

```bash
postman collection run postman/LeadFlow.postman_collection.json -e postman/LeadFlow-Local.postman_environment.json
```

Lead-specific errors: `409 DUPLICATE_LEAD` (with `details.existingLeadId`), `404 NOT_FOUND`, and `400 VALIDATION_ERROR` for a malformed id, a bad field or an unknown field (`details[].field` names it).

### n8n integration (outbox)

When a lead is created, the backend saves the lead **and** a `lead.created` event in the `automationevents` collection, then returns. Delivery to n8n happens in the background, so creating a lead never depends on n8n being up.

```
POST /api/leads → save lead → save event (PENDING) → 201
                                      │
       dispatcher (every OUTBOX_POLL_INTERVAL_MS) claims due events
                                      │
          POST N8N_WEBHOOK_URL  (header X-LeadFlow-Secret)
                 2xx → DELIVERED
                 error → PENDING, retry in 15s, 30s, 1m, 2m … (max 1h)
                 after OUTBOX_MAX_ATTEMPTS → FAILED (retry manually)
```

If the event can't be saved, the lead is removed again and the request fails with 500, so a lead never exists without its event. A transaction would be cleaner, but MongoDB transactions need a replica set.

Event sent to n8n:

```json
{ "eventId": "6f1c…uuid", "eventType": "lead.created", "timestamp": "2026-11-28T07:41:32.946Z",
  "data": { "leadId": "6b0a…", "name": "John Smith", "email": "john@example.com", "phone": "+1234567890", "source": "WEBSITE" } }
```

Settings in `backend/.env`:

| Variable | Default | |
|---|---|---|
| `N8N_WEBHOOK_URL` | (empty) | Empty = events are stored but not sent |
| `N8N_WEBHOOK_SECRET` | | Required when the URL is set |
| `OUTBOX_POLL_INTERVAL_MS` | 5000 | |
| `OUTBOX_MAX_ATTEMPTS` | 8 | About 1 hour of retries in total |

Inspect and retry events:

```bash
curl 'http://localhost:5000/api/automation-events?status=FAILED'
curl 'http://localhost:5000/api/automation-events?leadId=<leadId>'
curl -X POST http://localhost:5000/api/automation-events/<eventId>/retry    # FAILED only
```

#### n8n workflow setup

The workflow lives in `n8n/workflows/lead-created.json`. To import it, create the webhook credential from `N8N_WEBHOOK_SECRET`, publish it and restart n8n:

```bash
./n8n/setup.sh
```

You can rerun it; it overwrites the same workflow and credential. **LeadFlow - New Lead Trigger** does the following:

1. **Webhook** `POST /webhook/leadflow/lead-created`, protected by Header Auth on `X-LeadFlow-Secret`. A missing or wrong secret gets `403`.
2. **Validate & Deduplicate** checks the event structure and skips `eventId`s it has already processed. It remembers the last 1000, and they survive n8n restarts.
3. **Route by Result** sends the event to one of three responses: accepted → **Log Event** → `200 {"status":"accepted"}`; duplicate → `200 {"status":"duplicate"}`; invalid → `400 {"status":"invalid","errors":[…]}`.

4. **Email Sales Team** sends a plain-text "New lead: <name> (<source>)" email to `sales@leadflow.local` with all the lead's details. It runs **after** the webhook has already replied, so a mail problem never affects delivery from the backend. It retries 3 times, 5 seconds apart, and a failure shows up in the Executions tab.

#### Email notifications (Mailpit)

In development, emails go to **Mailpit**, a local test mail server in `docker-compose.yml`. Nothing leaves your machine.

- Inbox: **http://localhost:8025**
- n8n sends to `mailpit:1025` through the **LeadFlow SMTP (Mailpit)** credential, which `./n8n/setup.sh` creates.
- Mailpit keeps emails in memory, so restarting the container empties the inbox.

To send real emails, for example through Gmail: in n8n, open **Credentials → LeadFlow SMTP (Mailpit)** and set host `smtp.gmail.com`, port `465`, SSL/TLS on, your Gmail address as the user, and a Gmail **App Password**, which needs 2-step verification. Then change the recipient in the **Email Sales Team** node and publish. Don't rerun `setup.sh` afterwards, because it resets the credential to Mailpit.

Each accepted event is logged in `docker compose logs n8n` (`[leadflow] lead.created …`) and in the n8n **Executions** tab. A duplicate gets `200`, so the backend marks it delivered and stops retrying.

### AI scoring and follow-ups

Both run in the backend as outbox jobs, so they get the same retries, FAILED state and manual retry as n8n delivery, and show up in the test console. They are **off** unless `OPENAI_API_KEY` is set.

When a lead is created (with AI on), the backend also queues:

| Job | When | What it does |
|---|---|---|
| `lead.score` | right away | Sends the lead to OpenAI and saves `aiScore: { score 0-100, label, reason, model, scoredAt }`. Label is decided in code: **HOT** ≥ 70, **WARM** 40-69, **COLD** < 40 |
| `lead.follow_up` #1, #2, … | `createdAt` + each value in `FOLLOW_UP_DELAYS_MINUTES` (default 1 day and 3 days) | If the lead still needs it, OpenAI writes a short personal email, the backend sends it to the lead, and saves it in `followUps` |

A follow-up is **skipped** (the job is marked done, with `result: "skipped: …"`) when the lead:
- has been contacted by a person (`lastContactedAt` is set; the test console's "Set last contacted = now" does this),
- is no longer `NEW` (for example `QUALIFIED` or `LOST`),
- has no email (phone-only leads; WhatsApp is a later step),
- or already got that follow-up.

The check runs twice: before calling the AI and again right before sending, in case a salesperson got there in between. Follow-ups always go out in order: if #1 is still retrying (say the mail server is down), #2 waits.

**What OpenAI sees:** scoring gets the source, business type, requirements, budget, and only *whether* the lead left an email and a phone. Follow-up writing also gets the name. Email addresses and phone numbers are never sent. The prompts tell the model to treat lead text as data, and to never invent prices or availability. All prompts are in `services/ai.service.js`.

The OpenAI call uses Chat Completions with a strict JSON schema, and the answer is checked again with Zod. Any problem (no credits, rate limit, timeout, bad answer) throws, and the job is retried with backoff. The error message is in the job's `lastError`.

Settings in `backend/.env`:

| Variable | Default | |
|---|---|---|
| `OPENAI_API_KEY` | (empty) | Empty = AI off: no score or follow-up jobs are created |
| `OPENAI_MODEL` | `gpt-5.4-mini` | Any chat model that supports JSON schema output |
| `OPENAI_BASE_URL` | `https://api.openai.com/v1` | Only change it to point at a fake or compatible server for testing |
| `BUSINESS_NAME`, `BUSINESS_DESCRIPTION` | | Used in the prompts and the email sign-off |
| `FOLLOW_UP_DELAYS_MINUTES` | `1440,4320` | Minutes after creation. Empty = no follow-ups. Use e.g. `1,2` to see them quickly while testing |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS` | Mailpit (`localhost:1025`) | Where follow-up emails go |
| `MAIL_FROM` | `LeadFlow <hello@leadflow.local>` | Sender of follow-ups |

Follow-up emails land in Mailpit (**http://localhost:8025**) next to the n8n "new lead" emails. For real email, set the `SMTP_*` values (for Gmail: `smtp.gmail.com`, port `465`, `SMTP_SECURE=true`, an App Password).

Known limits:
- If the app crashes right after sending an email but before saving it, the retry sends it again.
- Follow-up jobs are created when the lead is created. Changing `FOLLOW_UP_DELAYS_MINUTES` only affects new leads.
- A lead created while AI was off never gets AI jobs. Use `POST /leads/:id/score` to score it.

**Testing without OpenAI credits:** run a fake server that answers in the same format and start the backend with `OPENAI_BASE_URL=http://127.0.0.1:9999`. Variables already set in the shell win over `backend/.env`:

```bash
OPENAI_BASE_URL=http://127.0.0.1:9999 FOLLOW_UP_DELAYS_MINUTES=0.25,0.5 npm start
```

### Startup and shutdown

- **MongoDB unreachable at startup:** the process exits with code 1 after 5 seconds, instead of running without a database.
- **Missing required variable:** the process exits at once, and the error names the variable.
- **`SIGINT` (Ctrl+C) or `SIGTERM`:** the server stops accepting connections, finishes requests already in progress, closes MongoDB, then exits. If shutdown takes longer than 10 seconds, the process is forced to exit.

## Day-to-day commands

```bash
docker compose up -d              # start
docker compose stop               # stop, keep containers
docker compose down               # remove containers, keep data
docker compose logs -f n8n        # follow the n8n logs
docker compose down -v            # ⚠ also DELETES all MongoDB and n8n data
```

Data lives in the named volumes `leadflow_mongo_data` and `leadflow_n8n_data`. It survives `down` and container recreation.

## Troubleshooting

- **App user missing, or a changed password has no effect:** the init script runs only when the data volume is empty. To recreate the users from `.env`, run `docker compose down -v` and start again. This erases all data. On a volume that already holds data, change the password with `db.updateUser()` instead.
- **`port is already allocated`:** change `MONGO_HOST_PORT` or `N8N_HOST_PORT` in `.env`.
- **Compose reports `set ... in .env`:** a required variable is missing from `.env`.
- **Backend fails with `ECONNREFUSED ...:27018`:** MongoDB isn't running. Run `docker compose up -d`.
- **Data doesn't appear in the Docker MongoDB:** check that `MONGODB_URI` in `backend/.env` uses the app user and `MONGO_HOST_PORT` (e.g. `mongodb://leadflow_app:…@localhost:27018/leadflow?authSource=leadflow`). A URI without credentials on port 27017 reaches a locally installed MongoDB instead. To confirm, `mongosh "$URI" --eval 'db.runCommand({connectionStatus:1}).authInfo'` should list `leadflow_app`.
- **Viewing the data in Compass:** connect with the same URI as the backend, not `localhost:27017`.
- **`[server] cannot listen on port 5000: EADDRINUSE`:** another backend is still running. Find it with `ss -ltnp | grep 5000`.
- **Events stuck in `PENDING` with `n8n responded 403`:** `N8N_WEBHOOK_SECRET` doesn't match the n8n credential. Rerun `./n8n/setup.sh`.
- **Events stuck with `ECONNREFUSED`:** n8n is down, or `N8N_WEBHOOK_URL` has the wrong port.
- **`lead.score` / `lead.follow_up` failing with `OpenAI responded 429: You have no credits remaining`:** add credits at platform.openai.com → Billing, then press Retry on the FAILED jobs (or wait for the next automatic retry).
- **`OpenAI responded 401`:** `OPENAI_API_KEY` is wrong or revoked.
- **Follow-ups failing with `ECONNREFUSED 127.0.0.1:1025`:** Mailpit is down or its SMTP port isn't published. Run `docker compose up -d mailpit`.
- **No AI jobs for new leads:** `OPENAI_API_KEY` is empty. The backend log says `AI scoring and follow-ups are off` at startup.
- **Backend fails with `Authentication failed`:** the password in `MONGODB_URI` in `backend/.env` doesn't match `MONGO_APP_PASSWORD` in `.env`.

## Pinned versions

- MongoDB `8.3.17`
- n8n `2.49.8`
- Mailpit `v1.34.0`

To upgrade, change `MONGO_IMAGE_TAG`, `N8N_IMAGE_TAG` or `MAILPIT_IMAGE_TAG` in `.env` and run `docker compose up -d`.
