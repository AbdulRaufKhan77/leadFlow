# LeadFlow Automation

Lead management and recovery. LeadFlow collects leads, rejects duplicates, emails the sales team about each new lead, scores every lead with AI (HOT / WARM / COLD), and sends AI-written follow-up emails to leads nobody has contacted yet.

One Node.js app and one MongoDB database. No Docker or n8n needed.

```
Lead sources → Express API → validation + duplicate check → MongoDB
                                                  │
                                    outbox (background jobs, with retries)
                                                  │
                     ┌────────────────────────────┼───────────────────────────────┐
              lead.notify_sales               lead.score                    lead.follow_up
          "new lead" email to sales    OpenAI → score on the lead   OpenAI writes it → email to the lead
                                                                    (1 day and 3 days later, if still needed)
```

Saving a lead never waits on email or AI. Those run in the background and retry on their own if something fails.

## Project structure

```
leadflow-automation/
├── backend/              Express API (Node.js, ES modules)
│   ├── src/
│   ├── public/index.html Browser test console
│   ├── package.json
│   └── .env.example
├── postman/              Postman collection + local environment
└── README.md
```

## Setup

You need:
- **Node.js 20.6 or newer** (for `--env-file`)
- **MongoDB** running locally on port 27017 (e.g. [install MongoDB Community](https://www.mongodb.com/docs/manual/administration/install-community/)), or a MongoDB Atlas connection string

```bash
cd backend
cp .env.example .env      # then set API_KEY (openssl rand -hex 32), and optionally OPENAI_API_KEY and the business name
npm install
npm run dev               # restarts on file changes; `npm start` without restarts
```

Open **http://localhost:5000/** for the test console (paste `API_KEY` into the key field at the top), or check `curl http://localhost:5000/api/health`.

`backend/.env` is gitignored. Never commit it.

## Backend

Plain Express 5 with few dependencies: `express`, `mongoose`, `zod` and `nodemailer`. OpenAI is called with plain `fetch`, no SDK. Environment variables are loaded with Node's built-in `--env-file`, and dev restarts use `--watch`.

### Layout

```
backend/src/
├── config/
│   ├── env.js                  Reads and checks environment variables
│   └── database.js             Connects to, disconnects from and pings MongoDB
├── middleware/
│   ├── logger.middleware.js    One log line per request: METHOD URL STATUS TIME
│   ├── cors.middleware.js      Lets the websites in CORS_ORIGINS call the API from the browser
│   ├── auth.middleware.js      requireApiKey: X-API-Key check for admin endpoints
│   ├── rateLimit.middleware.js Per-IP limit on public lead submissions
│   ├── validation.middleware.js  validate({ body, query, params }) with Zod schemas
│   └── error.middleware.js     AppError, 404 handler, central error handler
├── models/
│   ├── Lead.js                 Lead schema, allowed values, indexes, aiScore, followUps
│   └── AutomationEvent.js      Outbox / background job queue
├── validators/
│   └── lead.validator.js       Zod schemas and email/phone normalization
├── services/
│   ├── lead.service.js         Duplicate check, create, list, get and update
│   ├── automation.service.js   Background jobs: creates them, runs them, retries. One handler per job type
│   ├── ai.service.js           OpenAI calls and prompts (scoring, follow-up writing)
│   └── mail.service.js         Sends email over SMTP, or prints it to the console
├── controllers/
│   └── lead.controller.js      HTTP in/out only; calls the service
├── routes/
│   ├── health.routes.js
│   ├── automation.routes.js    List and retry background jobs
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
| Missing or wrong API key | 401 | `UNAUTHORIZED` |
| Unknown route or record | 404 | `NOT_FOUND` |
| Duplicate lead | 409 | `DUPLICATE_LEAD` |
| Unique index violation | 409 | `CONFLICT` |
| Body over 100 KB | 413 | `PAYLOAD_TOO_LARGE` |
| Too many lead submissions from one IP | 429 | `RATE_LIMITED` (with a `Retry-After` header) |
| Anything else | 500 | `INTERNAL_ERROR` (message hidden when `NODE_ENV=production`) |

For expected errors, throw `new AppError(status, code, message)`.

### Leads

| Field | Rules |
|---|---|
| `name` | Required, at most 200 characters |
| `email` / `phone` | At least one is required. Email is trimmed and lowercased. Phone has spaces, dashes, dots and brackets removed and must be international format (`+971501234567`) |
| `source` | Required: `WEBSITE` `FACEBOOK` `INSTAGRAM` `GOOGLE_ADS` `WHATSAPP` `REFERRAL` `MANUAL` `OTHER` |
| `status` | `NEW` (default) `QUALIFIED` `CONTACTED` `FOLLOW_UP` `CONVERTED` `LOST` |
| `priority` | `LOW` `MEDIUM` (default) `HIGH` |
| `budget` | Number of 0 or more |
| `businessType`, `requirements`, `assignedTo` | Optional |
| `lastContactedAt` | Optional. The last time a *person* contacted the lead; setting it stops automatic follow-ups |
| `aiScore`, `followUps` | Read-only, filled in by the AI jobs |

The API rejects unknown fields, so a typo such as `emial` comes back as an error instead of being silently dropped.

**Duplicate policy:** a new lead is rejected with `409 DUPLICATE_LEAD` when a lead with the same email **or** phone was created within the last `DUPLICATE_WINDOW_HOURS` (default 24; `0` turns the check off). The response includes `existingLeadId`. Known limit: two identical requests arriving at the same instant can both get through.

### API

Base URL: `http://localhost:5000/api`. Successful responses wrap the result in `data`.

**Public** endpoints are marked 🌐. Everything else is **admin** and needs the header `X-API-Key: <API_KEY>`.

| Method | Path | Body / query | Success |
|---|---|---|---|
| `GET` | `/health` 🌐 | | `200` (`503` when the DB is down) |
| `POST` | `/leads` 🌐 | lead fields | `201 { data: lead }`. Rate limited per IP |
| `GET` | `/leads` | `page`, `limit` (≤100, default 20), `status`, `priority`, `source`, `aiLabel` (`HOT` `WARM` `COLD`), `search`, `sort` (`newest` default, or `score`) | `200 { data: [...], pagination }` |
| `GET` | `/leads/:id` | | `200 { data: lead }` |
| `PATCH` | `/leads/:id` | any of: `name` `email` `phone` `source` `businessType` `requirements` `budget` `priority` `assignedTo` `lastContactedAt` | `200 { data: lead }` |
| `PATCH` | `/leads/:id/status` | `{ "status": "CONTACTED" }` | `200 { data: lead }` |
| `POST` | `/leads/:id/score` | | `202` queues a new AI score (`409 AI_DISABLED` without an OpenAI key) |
| `GET` | `/automation-events` | `page`, `limit`, `status`, `leadId` | `200 { data: [...], pagination }` |
| `POST` | `/automation-events/:eventId/retry` | | `200` (FAILED jobs only, else `409 NOT_RETRYABLE`) |

```bash
KEY=<API_KEY from backend/.env>

# Create (public)
curl -X POST http://localhost:5000/api/leads -H 'Content-Type: application/json' -d '{
  "name": "Sara Khan", "email": "sara@example.com", "phone": "+971501234567",
  "source": "WEBSITE", "businessType": "Villa",
  "requirements": "3-bed villa, moving next month", "budget": 2500000 }'

# List, filter, search (admin)
curl -H "X-API-Key: $KEY" 'http://localhost:5000/api/leads?status=NEW&source=WEBSITE'
curl -H "X-API-Key: $KEY" 'http://localhost:5000/api/leads?search=sara'
curl -H "X-API-Key: $KEY" 'http://localhost:5000/api/leads?aiLabel=HOT&sort=score'     # hottest leads first

# Update, mark as contacted (stops follow-ups), change status
curl -X PATCH http://localhost:5000/api/leads/<id> -H "X-API-Key: $KEY" -H 'Content-Type: application/json' \
  -d '{"assignedTo": "omar", "lastContactedAt": "2026-12-01T10:30:00Z"}'
curl -X PATCH http://localhost:5000/api/leads/<id>/status -H "X-API-Key: $KEY" -H 'Content-Type: application/json' \
  -d '{"status": "CONTACTED"}'

# Score again with AI, e.g. after editing the requirements
curl -X POST -H "X-API-Key: $KEY" http://localhost:5000/api/leads/<id>/score

# Background jobs
curl -H "X-API-Key: $KEY" 'http://localhost:5000/api/automation-events?status=FAILED'
curl -X POST -H "X-API-Key: $KEY" http://localhost:5000/api/automation-events/<eventId>/retry
```

## Connecting a website form

Your website sends leads straight to the public endpoint. Add the site's address to `CORS_ORIGINS` in `backend/.env` (e.g. `CORS_ORIGINS=https://yoursite.com,https://www.yoursite.com`) and restart the backend. Then, in the site's JavaScript:

```js
const response = await fetch('https://<your-api>/api/leads', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ name, email, phone, source: 'WEBSITE', requirements, budget }),
});
if (response.status === 201) { /* thank you */ }
else if (response.status === 409) { /* already received: also show "thank you" */ }
else if (response.status === 429) { /* too many tries: ask to wait */ }
else { /* 400: show (await response.json()).error.details */ }
```

**Never put `API_KEY` in website code.** Anyone can read it there. The website only ever creates leads, which doesn't need the key.

## Security

| What | How |
|---|---|
| **Admin endpoints** (read/edit leads, re-score, jobs) | Need `X-API-Key` equal to `API_KEY`. Compared in constant time. The backend refuses to start without a key of at least 16 characters |
| **Creating leads** (public, for website forms) | Rate limited per IP: `LEAD_RATE_LIMIT_MAX` per `LEAD_RATE_LIMIT_WINDOW_MINUTES` (default 10 per 15 min), then `429` |
| **Browsers on other sites** | Blocked unless the site is in `CORS_ORIGINS`. (CORS only affects browsers; servers, curl and Postman aren't limited by it, which is why the API key still matters) |

Known limits:
- Rate-limit counts live in memory: they reset on restart and aren't shared between several API instances. Behind a proxy (nginx, a load balancer, most hosting platforms), set `TRUST_PROXY=true`, otherwise every visitor looks like the proxy's IP and they share one limit.
- One shared API key for everyone. Per-user logins come with the dashboard.
- A `409 DUPLICATE_LEAD` answer tells the caller that this email or phone was already submitted recently.

## Background jobs

Creating a lead saves the lead **and** its jobs in the `automationevents` collection, then returns. A dispatcher in the same process runs due jobs every `OUTBOX_POLL_INTERVAL_MS`:

```
job PENDING → run handler → success → DELIVERED (with a short result note, e.g. "score 85 (HOT)")
                          → error   → PENDING again, retry in 15s, 30s, 1m, 2m … (max 1h between tries)
                                      after OUTBOX_MAX_ATTEMPTS → FAILED (press Retry or call the retry API)
```

| Job | When | What it does |
|---|---|---|
| `lead.notify_sales` | right away | Emails the lead's details to `SALES_EMAIL` |
| `lead.score` | right away (AI on) | OpenAI scores the lead; saves `aiScore: { score 0-100, label, reason, model, scoredAt }` |
| `lead.follow_up` #1, #2 | `createdAt` + each value in `FOLLOW_UP_DELAYS_MINUTES` (AI on) | OpenAI writes a short personal email, it's sent to the lead and saved in `followUps` |
| `lead.reply_alert` | when a lead replies (reply detection on) | Emails `SALES_EMAIL`: "<name> replied!" |

If the jobs can't be saved, the lead is removed again and the request fails with 500, so a lead never exists without its jobs. (Transactions would be cleaner, but they need a MongoDB replica set.)

### AI scoring

OpenAI returns a score from 0 to 100 and a one-sentence reason. The label comes from fixed cut-offs in code: **HOT** ≥ 70, **WARM** 40-69, **COLD** < 40. The prompt tells the model to weigh:
- whether a budget is given and realistic for the request
- how specific the requirements are
- urgency or timeline
- how strong the lead source usually is
- whether both email and phone were left

Missing information lowers the score. It's AI judgment guided by these rules, not yet learned from real sales outcomes.

### Follow-ups

A follow-up is **skipped** (job done, `result: "skipped: …"`) when the lead:
- unsubscribed,
- replied to one of our emails (see [Reply detection](#reply-detection)),
- has been contacted by a person (`lastContactedAt` set; the test console's "Set last contacted = now" does this),
- is no longer `NEW`,
- has no email (phone-only leads),
- or already got that follow-up.

This is checked before calling the AI and again right before sending, in case a salesperson got there in between. Follow-ups always go out in order: if #1 is still retrying, #2 waits.

Every follow-up ends with an **unsubscribe link** and carries the standard `List-Unsubscribe` / `List-Unsubscribe-Post` headers, so Gmail and Outlook show their own "Unsubscribe" button. The link (`PUBLIC_BASE_URL/api/unsubscribe/<token>`) opens a small page with a button. Opening the link alone doesn't unsubscribe, because email security scanners open every link in an email. Pressing the button, or the mail app's one-click unsubscribe, sets `unsubscribedAt`, and that lead gets no more follow-ups.

### Reply detection

When a lead replies, follow-ups must stop. The backend reads the inbox that replies go to (over IMAP, which Gmail and Outlook both support) every `IMAP_POLL_INTERVAL_MS`:

1. A new email that quotes one of our follow-ups (its `In-Reply-To` / `References` contains the follow-up's Message-ID) belongs to that lead.
2. Otherwise, an email *from* the address of a lead we've followed up counts too (e.g. they wrote a new email instead of pressing Reply).
3. Out-of-office auto-replies, mailing-list mail and bounces are ignored.

On a match: `repliedAt` is set (remaining follow-ups are skipped) and sales gets a "<name> replied!" email. Each lead is only handled once, so restarts don't send duplicate alerts. The inbox is only read: nothing is moved, deleted or marked as read.

Set it up (Gmail):

```
MAIL_FROM=Your Company <you@gmail.com>
MAIL_REPLY_TO=you@gmail.com        # replies must land in the inbox below
IMAP_HOST=imap.gmail.com
IMAP_PORT=993                      # IMAP_USER / IMAP_PASS default to SMTP_USER / SMTP_PASS
```

Off while `IMAP_HOST` is empty. Then sales should press "Set last contacted = now" after talking to a lead, so follow-ups stop.

Known limits: it checks `INBOX` only (not other folders/labels), and replies sent to a different address than `MAIL_REPLY_TO`/`MAIL_FROM` aren't seen.

### What OpenAI sees

Scoring gets the source, business type, requirements, budget, and only *whether* the lead left an email and a phone. Follow-up writing also gets the name. Email addresses and phone numbers are never sent. The prompts tell the model to treat lead text as data and never to invent prices or availability. All prompts are in `services/ai.service.js`. Answers use a strict JSON schema and are checked again with Zod.

### Email

With `SMTP_HOST` empty (the default), emails are **printed in the backend console** instead of sent, so you can see exactly what would go out:

```
[mail] (console only, SMTP_HOST not set)
  To:      sales@leadflow.local
  Subject: New lead: Sara Khan (WEBSITE)
  ...
```

To send real email, fill in the `SMTP_*` values. For Gmail: `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=465`, `SMTP_SECURE=true`, your address as `SMTP_USER`, and a Gmail **App Password** (needs 2-step verification) as `SMTP_PASS`.

### Settings (`backend/.env`)

| Variable | Default | |
|---|---|---|
| `MONGODB_URI` | (required) | `mongodb://localhost:27017/leadflow` |
| `API_KEY` | (required, ≥ 16 characters) | Admin key, sent as `X-API-Key`. Generate with `openssl rand -hex 32` |
| `CORS_ORIGINS` | (empty) | Websites allowed to call the API from the browser, comma-separated |
| `LEAD_RATE_LIMIT_MAX` / `LEAD_RATE_LIMIT_WINDOW_MINUTES` | `10` / `15` | Public lead submissions per IP per window |
| `TRUST_PROXY` | `false` | Set `true` behind a proxy or load balancer |
| `PORT` | `5000` | |
| `DUPLICATE_WINDOW_HOURS` | `24` | `0` = no duplicate check |
| `OUTBOX_POLL_INTERVAL_MS` | `5000` | How often due jobs are picked up |
| `OUTBOX_MAX_ATTEMPTS` | `8` | Then FAILED |
| `OPENAI_API_KEY` | (empty) | Empty = AI off: no score or follow-up jobs are created |
| `OPENAI_MODEL` | `gpt-5.4-mini` | Any chat model that supports JSON schema output |
| `OPENAI_BASE_URL` | `https://api.openai.com/v1` | Only change it to point at a fake or compatible server for testing |
| `BUSINESS_NAME`, `BUSINESS_DESCRIPTION` | | Used in the prompts and the email sign-off |
| `FOLLOW_UP_DELAYS_MINUTES` | `1440,4320` | Minutes after creation (1 and 3 days). Empty = no follow-ups. Use `1,2` while testing |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS` | empty = console | |
| `MAIL_FROM` | `LeadFlow <hello@leadflow.local>` | Sender |
| `SALES_EMAIL` | `sales@leadflow.local` | Receives the "new lead" and "replied" emails |
| `MAIL_REPLY_TO` | (empty = `MAIL_FROM`) | Where leads' replies go. Should be the inbox IMAP reads |
| `PUBLIC_BASE_URL` | `http://localhost:5000` | This backend's public address, used in unsubscribe links |
| `IMAP_HOST` | (empty = reply detection off) | e.g. `imap.gmail.com` |
| `IMAP_PORT`, `IMAP_SECURE` | `993`, `true` | |
| `IMAP_USER`, `IMAP_PASS` | `SMTP_USER`, `SMTP_PASS` | |
| `IMAP_POLL_INTERVAL_MS` | `60000` | How often the inbox is checked |

Variables already set in the shell win over `backend/.env`, which is handy for one-off tests:

```bash
FOLLOW_UP_DELAYS_MINUTES=0.5,1 npm start
```

**Testing tip:** a second backend for experiments must use its own database (e.g. `MONGODB_URI=mongodb://localhost:27017/leadflow_test PORT=5056 npm start`). Two backends on the same database share one job queue, so each would run the other's jobs.

Known limits:
- If the app crashes right after sending an email but before saving that it was sent, the retry sends it again.
- Follow-up jobs are created with the lead; changing `FOLLOW_UP_DELAYS_MINUTES` only affects new leads.
- A lead created while AI was off never gets AI jobs. Use `POST /leads/:id/score` to score it.

## Testing

### Test console (browser)

With the backend running, open **http://localhost:5000/** and paste `API_KEY` into the key field at the top (it's remembered in that browser). It's a single HTML page (`backend/public/index.html`, plain JavaScript, no build step) for trying the API by hand:
- create leads ("Fill sample" generates a unique email and phone)
- list, search, filter (including by AI label) and sort by AI score
- open a lead to change its status, assignee, priority, budget and requirements
- see its AI score and reason, re-score it, read the follow-up emails sent to it, and whether it replied or unsubscribed
- watch its jobs go from PENDING to DELIVERED (refreshes every 5s) and retry FAILED ones

It's served only when `NODE_ENV` isn't `production`.

### Postman

Import `postman/LeadFlow.postman_collection.json` and `postman/LeadFlow-Local.postman_environment.json`, select **LeadFlow Local**, set its `apiKey` value to your `API_KEY` (don't commit it), and run top to bottom. From the terminal:

```bash
postman collection run postman/LeadFlow.postman_collection.json -e postman/LeadFlow-Local.postman_environment.json \
  --env-var "apiKey=$(grep ^API_KEY= backend/.env | cut -d= -f2-)"
```

## Startup and shutdown

- **MongoDB unreachable at startup:** the process exits with code 1 after 5 seconds.
- **Missing required variable:** the process exits at once, and the error names the variable.
- **`SIGINT` (Ctrl+C) or `SIGTERM`:** stops accepting connections, finishes requests and the job in progress, closes MongoDB, then exits (forced after 10 seconds).

## Troubleshooting

- **`401 UNAUTHORIZED`:** missing or wrong `X-API-Key`. In the test console, paste `API_KEY` into the key field.
- **`429 RATE_LIMITED` while testing:** raise `LEAD_RATE_LIMIT_MAX` in `backend/.env`, or restart the backend (counts reset).
- **Website form fails with a CORS error in the browser console:** add the site's exact origin (scheme + host + port, no path, e.g. `https://www.yoursite.com`) to `CORS_ORIGINS` and restart.
- **Backend won't start: `Missing required environment variable: API_KEY`:** add `API_KEY` to `backend/.env`.
- **`connect ECONNREFUSED 127.0.0.1:27017`:** MongoDB isn't running. `sudo systemctl start mongod`.
- **`[server] cannot listen on port 5000: EADDRINUSE`:** another backend is still running. Find it with `ss -ltnp | grep 5000`.
- **AI jobs failing with `OpenAI responded 429: You have no credits remaining`:** add credits at platform.openai.com → Billing, then press Retry on the FAILED jobs (or wait for the next automatic retry).
- **`OpenAI responded 401`:** `OPENAI_API_KEY` is wrong or revoked.
- **No AI jobs for new leads:** `OPENAI_API_KEY` is empty. The startup log says `AI scoring and follow-ups are off`.
- **Emails only appear in the console:** that's expected while `SMTP_HOST` is empty.
- **`[inbox] check failed: ...`:** wrong `IMAP_*` settings. For Gmail, IMAP must be allowed and you need an App Password.
- **A lead replied but follow-ups continued:** the reply went to a different address than `MAIL_REPLY_TO`, or reply detection is off (`IMAP_HOST` empty). The startup log says which.
- **Unsubscribe link points at localhost:** set `PUBLIC_BASE_URL` to the backend's real address.
- **Email jobs failing with `Invalid login`:** wrong `SMTP_USER` / `SMTP_PASS` (for Gmail, use an App Password).

## History

The first version also ran MongoDB, n8n and a Mailpit test inbox in Docker, with n8n sending the "new lead" email. It was removed to keep the project simple, and is in git history (commit `e60c846`) if it's ever needed again. The old Docker data volumes (`leadflow_mongo_data`, `leadflow_n8n_data`) still exist in Docker Desktop. Their passwords are in the gitignored `.env.docker-old`.
