# LeadFlow Automation

Lead management and recovery. LeadFlow collects leads, rejects duplicates, emails the sales team about each new lead, scores every lead with AI (HOT / WARM / COLD), and sends AI-written follow-up emails to leads nobody has contacted yet.

A Node.js backend, a React dashboard for the sales team, and one MongoDB database. No Docker or n8n needed.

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
│   ├── demo/index.html   Sample customer website for demos (/demo, demo mode only)
│   ├── scripts/          create-user.js, demo-reset.js
│   ├── public/index.html Old API test console (/console/, dev only)
│   ├── package.json
│   └── .env.example
├── dashboard/            Sales dashboard (React + Vite), served by the backend at /
├── postman/              Postman collection + local environment
├── api/index.js          Vercel serverless function (the whole backend, see DEPLOY.md)
├── vercel.json           Vercel build, routes and daily cron
├── DEPLOY.md             How to put LeadFlow online (Vercel + MongoDB Atlas)
├── TESTING.md            Step-by-step manual test in demo mode
└── README.md
```

## Setup

You need:
- **Node.js 20.6 or newer** (for `--env-file`)
- **MongoDB** running locally on port 27017 (e.g. [install MongoDB Community](https://www.mongodb.com/docs/manual/administration/install-community/)), or a MongoDB Atlas connection string

```bash
# 1. Backend
cd backend
cp .env.example .env      # optionally set OPENAI_API_KEY and the business name
npm install
npm run create-company -- "Your Company" you@company.com "Your Name"   # asks for a password (min 10 characters)

# 2. Dashboard (build once; the backend serves it)
cd ../dashboard
npm install
npm run build

# 3. Run
cd ../backend
npm run dev               # restarts on file changes; `npm start` without restarts
```

Open **http://localhost:5000/** and log in. `curl http://localhost:5000/api/health` checks the API.

Working on the dashboard itself? Keep the backend running and use `cd dashboard && npm run dev`: it opens http://localhost:5173 with instant reload and forwards `/api` to the backend.

`create-company` prints the company's **form key** (for its website forms) and **API key** (for scripts and Postman, shown only once). Everything else (business description, who gets alerts, follow-up timing, the website form code, a new API key) is on the dashboard's **Settings** page.

`backend/.env` is gitignored. Never commit it.

**Updating from a version before company accounts?** Run `cd backend && npm run migrate:companies` once. It puts your existing leads, jobs and users into one company (your old `API_KEY` becomes that company's API key, so Postman keeps working) and updates the database indexes. Until then the server warns at startup and the dashboard shows no leads. For the demo database, `npm run demo:reset` does the same.

## Giving a demo

A demo shows both sides: the **customer** filling in a business's website form, and the **sales team** handling the lead in the dashboard. Demo mode runs on a **separate database** (`leadflow_demo`), so your real leads are never touched.

```bash
cd backend
DEMO_PASSWORD='choose-a-password' npm run demo:reset   # sample leads + a demo login (demo@leadflow.local)
npm run demo                                           # backend in demo mode on :5000
```

| Screen | URL |
|---|---|
| Customer (open on your phone) | `http://<laptop-ip>:5000/demo` (same Wi-Fi; `hostname -I` shows the IP). Add `?source=instagram`, `?source=facebook`, ... to show other channels |
| Sales team (laptop) | `http://localhost:5000/`, log in as `demo@leadflow.local` |

What demo mode changes:
- Uses the `leadflow_demo` database (`DEMO_MONGODB_URI` to change it).
- Follow-ups go out after **1 and 3 minutes** instead of days (`DEMO_FOLLOW_UP_DELAYS_MINUTES`; `demo:reset` puts the demo company's settings back to these values).
- The inbox is checked every 15 seconds (if reply detection is set up).
- Serves the customer page at `/demo`, and shows a **Demo** badge plus a **Simulate customer reply** button on each lead (same effect as a real reply, for when no inbox is connected).

A 3-minute story:
1. **Customer (phone):** open `/demo`, fill in "Buy a penthouse, this month, budget 6,000,000", send.
2. **Sales (laptop):** within 10 seconds it's on the Today screen, scored HOT with a reason. Sales got a "New lead" email.
3. **Nobody calls:** after a minute the customer gets a personal follow-up email (or show it on the lead page).
4. **The customer replies** (or press *Simulate customer reply*): the lead jumps to "Replied: get back to them now", and sales gets "<name> replied!".
5. **Sales taps WhatsApp:** the chat opens, the lead is marked contacted, follow-ups stop.
6. **Stats:** response time, leads brought back by follow-ups, where leads come from.

For the best demo: add OpenAI credits (otherwise new leads aren't scored and no follow-up is written), and set the `SMTP_*` values to a real mailbox so the follow-up actually arrives on your phone. Run `npm run demo:reset` before each demo for a clean start. It only works on a database whose name contains "demo".

## Dashboard

React 19 + Vite + React Router, plain JavaScript and plain CSS (no UI library). Built for phones first: navigation sits at the bottom on small screens.

| Page | What it's for |
|---|---|
| **Landing page** (`/`, logged out) | Public home page: what LeadFlow does, how it works, features, who it's for. Buttons: **Create your account** (`/signup`) and **Log in** (`/login`) |
| **Sign up** (`/signup`), **Confirm email** (`/verify-email`) | A business owner creates the company and their login. See [Sign-up](#sign-up) |
| **Today** (`/`) | Who to talk to now: leads who **replied** to a follow-up, then **HOT** leads nobody has contacted, then everyone still waiting (oldest first). Plus 3 numbers for the last 7 days. Refreshes every 30s |
| **Leads** (`/leads`) | All leads: search, filter by status and AI label, sort by newest or AI score. Filters are in the URL |
| **Add lead** (`/leads/new`) | Add a lead by hand, e.g. someone who replied to your cold email, called, or walked in. It gets an AI score like any other lead. Follow-ups are optional per lead (off by default for email replies, since you're already talking) |
| **Lead** (`/leads/:id`) | **Call / WhatsApp / Email** buttons open the app *and* record the contact (which stops follow-ups and moves a NEW lead to CONTACTED). Status, AI score and reason, follow-ups sent and the next one due, an on/off switch for follow-ups, notes, and the full history with who did what |
| **Stats** (`/stats`) | New leads, typical response time, leads brought back by follow-ups, conversions, leads per day, AI labels, sources, statuses. 7 / 30 / 90 days |
| **Settings** (`/settings`) | Your lead form link (one per channel), business name and description (for the AI), who gets new-lead alerts, follow-ups on/off and when (up to 3), ready-to-paste website form code, AI used this month, **Team** (invite by email, remove members, cancel invites), a new API key. Everyone sees it; only the owner can change it |
| **Today: Get started** (owner only) | A checklist until it's done or hidden: describe your business, share your form link (ticked by the first lead), invite your team |
| **Forgot password** (`/forgot-password`), **Reset password** (`/reset-password`), **Join team** (`/accept-invite`) | Opened from the emails. Work logged in or out. The link's token is removed from the address bar once the page reads it |

```
dashboard/src/
├── main.jsx            Entry: router + login state
├── App.jsx             Routes; shows the login page when logged out
├── api.js              fetch wrapper for /api (the login cookie is sent automatically)
├── auth.jsx            Who is logged in; login / logout
├── format.js           Dates, money, labels
├── styles.css          All styles (light + dark)
├── components/         Layout (top/bottom nav), LeadCard, Badges
└── pages/              LandingPage, LoginPage, AccountPages (sign up, confirm email, forgot/reset password, join team), HomePage, LeadsPage, AddLeadPage, LeadPage, StatsPage, SettingsPage
```

### Users and login

Every user belongs to one **company** and only ever sees that company's leads, jobs and stats. A business owner signs up on the website ([Sign-up](#sign-up)), or you create the company and owner from the terminal (active at once, no email confirmation). The owner then invites the team from **Settings → Team** (`create-user` still works too):

```bash
cd backend
npm run create-company -- "Sara Realty" owner@sararealty.com "Owner Name"   # new company + its owner
npm run create-user -- sara@sararealty.com "Sara Khan" member               # add someone (owner | member)
```

With more than one company, `create-user` asks for the company id as a last argument and lists the companies.

#### Sign-up

1. **Sign up** (`/signup`): business name, owner's name, email, password. This creates the company (status `pending`, AI limit `SIGNUP_AI_MONTHLY_LIMIT`, new-lead alerts to the owner) and its owner (`emailVerified: false`), and emails a confirmation link (24 hours). The page always says "check your email", so it can't be used to find out who has an account: an email that already has a login gets a "you already have a login" email instead, and signing up again before confirming sends a new link (no second company). 5 sign-ups per hour per IP.
2. **Confirm** (`/verify-email`): the link confirms the email. `ADMIN_EMAIL` gets a "new sign-up" email with the approve command.
3. **Approve** (you): until then the owner can't log in ("waiting for approval") and the company's form link and API don't work.

```bash
cd backend
npm run approve-company                                  # list sign-ups waiting
npm run approve-company -- <company id | owner email>    # approve; emails the owner a login link
npm run approve-company -- --reject <company id | email> # delete a sign-up (company + login)
```

For the live site, run it against Atlas with the live address, so the email's link is right: `MONGODB_URI="<Atlas URI>" PUBLIC_BASE_URL=https://<your-site> npm run approve-company -- <id>`.

`SIGNUP_REQUIRES_APPROVAL=false` skips step 3: the confirmation link logs the owner straight in. A company set back to `pending` in the database is logged out and its form stops.

Members never sign up: they join through an owner's invite. A reset-password link also confirms the email.

- Passwords are hashed with scrypt (built into Node). Minimum 10 characters.
- Logging in sets an `httpOnly`, `SameSite=Lax` session cookie (30 days; `Secure` when `NODE_ENV=production`). The session is stored in MongoDB (`sessions`, token hashed) and logging out deletes it.
- Change requests sent with the cookie must come from our own origin (CSRF check), otherwise `403`.
- Login is rate limited to 10 attempts per 15 minutes per IP. A wrong email and a wrong password get the same answer.
- **Team invites** (owner only): the invite email has a link that works for 7 days and only once. The invited person picks their own password and is logged in. Inviting the same email again replaces the old link. The owner also gets the link on screen, to send it another way if the email doesn't arrive. Removing a member logs them out at once; the owner can't be removed.
- **Forgot password**: the answer is the same whether or not the email has an account, and the email is sent after the response, so neither the message nor the timing tells. The link works for 1 hour and only once; asking again replaces it. Setting a new password logs the user out everywhere. 5 requests per 15 minutes per IP; using links is limited to 20 per 15 minutes.
- Scripts and Postman can use the company's API key (`X-API-Key` header) instead of logging in. It only gives access to that company.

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
│   ├── cors.middleware.js      Website forms: any site. Rest of the API: only the sites in CORS_ORIGINS
│   ├── auth.middleware.js      requireAuth: session cookie or company API key -> req.user.companyId; CSRF check
│   ├── rateLimit.middleware.js Per-IP limits: lead submissions and logins
│   ├── validation.middleware.js  validate({ body, query, params }) with Zod schemas
│   └── error.middleware.js     AppError, 404 handler, central error handler
├── models/
│   ├── Company.js              A business using LeadFlow: name, form key, API key (hashed)
│   ├── Lead.js                 Lead schema, allowed values, indexes, aiScore, followUps
│   ├── AutomationEvent.js      Outbox / background job queue
│   ├── User.js                 Dashboard users
│   └── Session.js              Login sessions (expire by themselves)
├── validators/
│   └── lead.validator.js       Zod schemas and email/phone normalization
├── services/
│   ├── company.service.js      Create companies; find one by form key or API key
│   ├── lead.service.js         Duplicate check, create, list, get and update (always within one company)
│   ├── automation.service.js   Background jobs: creates them, runs them, retries. One handler per job type
│   ├── ai.service.js           OpenAI calls and prompts (scoring, follow-up writing)
│   ├── mail.service.js         Sends email over SMTP, or prints it to the console
│   ├── inbox.service.js        Reply detection (IMAP)
│   ├── auth.service.js         Passwords, login, sessions
│   └── dashboard.service.js    "Needs attention" lists and stats
├── controllers/
│   └── lead.controller.js      HTTP in/out only; calls the service
├── routes/
│   ├── health.routes.js
│   ├── automation.routes.js    List and retry background jobs
│   ├── auth.routes.js          Login, logout, current user
│   ├── dashboard.routes.js     Data for the dashboard
│   ├── unsubscribe.routes.js   Public unsubscribe page
│   ├── form.routes.js          Public: website forms submit leads (form key in the URL)
│   └── lead.routes.js          URL → validate() → controller
├── app.js                      Builds the Express app (middleware + routes)
└── server.js                   Starts the app, handles graceful shutdown
```

Each request flows `route → validate() → controller → service → model`. Errors thrown anywhere, including in async code, reach `error.middleware.js`.

**Company isolation.** Every service function takes the caller's `companyId` first (from `req.user`, set by `requireAuth`), and every lead, job and stats query filters by it. Another company's lead id answers `404`, exactly like an id that doesn't exist. Background jobs carry the `companyId` of their lead. `backend/test/isolation.test.js` checks all of this (`npm test`).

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
| Not logged in, or wrong API key | 401 | `UNAUTHORIZED` |
| Wrong email or password | 401 | `INVALID_LOGIN` |
| Change request from another website | 403 | `FORBIDDEN` |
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
| `source` | Required: `WEBSITE` `FACEBOOK` `INSTAGRAM` `GOOGLE_ADS` `WHATSAPP` `EMAIL` `REFERRAL` `MANUAL` `OTHER` |
| `status` | `NEW` (default) `QUALIFIED` `CONTACTED` `FOLLOW_UP` `CONVERTED` `LOST` |
| `priority` | `LOW` `MEDIUM` (default) `HIGH` |
| `budget` | Number of 0 or more |
| `businessType`, `requirements`, `assignedTo` | Optional |
| `lastContactedAt` | Optional. The last time a *person* contacted the lead; setting it stops automatic follow-ups. `firstContactedAt` is set once, for the response-time stat |
| `followUpsStopped` | Optional boolean. `true` = no more automatic follow-ups for this lead. Can be set when adding a lead from the dashboard or API (for example a reply to your cold email), but not from website forms |
| `activity` | Read-only log of contacts, status changes, notes and follow-up switches, each with who and when |
| `aiScore`, `followUps` | Read-only, filled in by the AI jobs |

The API rejects unknown fields, so a typo such as `emial` comes back as an error instead of being silently dropped.

**Duplicate policy:** a new lead is rejected with `409 DUPLICATE_LEAD` when a lead with the same email **or** phone was created within the last `DUPLICATE_WINDOW_HOURS` (default 24; `0` turns the check off). The response includes `existingLeadId`. Known limit: two identical requests arriving at the same instant can both get through.

### API

Base URL: `http://localhost:5000/api`. Successful responses wrap the result in `data`.

**Public** endpoints are marked 🌐. Everything else needs a logged-in dashboard session (cookie) or the company's API key in the header `X-API-Key`, and only sees that company's data.

| Method | Path | Body / query | Success |
|---|---|---|---|
| `GET` | `/health` 🌐 | | `200` (`503` when the DB is down) |
| `POST` | `/forms/:formKey/leads` 🌐 | lead fields | `201 { data: { id } }`. For website forms. Rate limited per IP. `404 FORM_NOT_FOUND` for an unknown key |
| `POST` | `/leads` | lead fields | `201 { data: lead }`. Add a lead by hand or from a script |
| `GET` | `/leads` | `page`, `limit` (≤100, default 20), `status`, `priority`, `source`, `aiLabel` (`HOT` `WARM` `COLD`), `search`, `sort` (`newest` default, or `score`) | `200 { data: [...], pagination }` |
| `GET` | `/leads/:id` | | `200 { data: lead }` |
| `PATCH` | `/leads/:id` | any of: `name` `email` `phone` `source` `businessType` `requirements` `budget` `priority` `assignedTo` `lastContactedAt` | `200 { data: lead }` |
| `PATCH` | `/leads/:id/status` | `{ "status": "CONTACTED" }` | `200 { data: lead }` |
| `POST` | `/leads/:id/score` | | `202` queues a new AI score, or returns the one already waiting (no duplicates). `409 AI_DISABLED` without an OpenAI key, `429 AI_LIMIT_REACHED` when the monthly AI limit is used up |
| `POST` | `/leads/:id/contact` | `{ "channel": "CALL" }` (`CALL` `WHATSAPP` `EMAIL` `MEETING` `OTHER`), optional `note` | `200` records the contact; NEW → CONTACTED |
| `POST` | `/leads/:id/notes` | `{ "text": "..." }` | `201 { data: lead }` |
| `GET` | `/dashboard/attention` | | `200 { data: { replied, hot, waiting } }` |
| `GET` | `/dashboard/stats` | `days` (1-365, default 7) | `200 { data: { totalLeads, bySource, byLabel, byStatus, medianResponseMinutes, recoveredByFollowUps, converted, perDay, ... } }` |
| `POST` | `/auth/login` 🌐 | `{ "email", "password" }` | `200 { data: user }` + session cookie (`401 INVALID_LOGIN`; with the right password `403 EMAIL_NOT_VERIFIED` or `403 COMPANY_PENDING`) |
| `POST` | `/auth/logout` 🌐 | | `204` |
| `GET` | `/auth/me` | | `200 { data: user }` |
| `POST` | `/auth/signup` 🌐 | `{ "companyName", "name", "email", "password" }` | `202`, always the same answer. See [Sign-up](#sign-up) |
| `POST` | `/auth/verify-email` 🌐 | `{ "token" }` | `200 { data: { status: "pending", companyName } }`, or `{ status: "active", user }` + session cookie when approval is off (`400 INVALID_LINK`) |
| `POST` | `/auth/forgot-password` 🌐 | `{ "email" }` | `202`, always the same answer. Emails a reset link if the account exists |
| `POST` | `/auth/reset-password` 🌐 | `{ "token", "password" }` | `200 { data: { email } }` (`400 INVALID_LINK` when expired or used) |
| `GET` | `/auth/invite` 🌐 | `token` | `200 { data: { email, name, companyName, invitedBy } }` (`400 INVALID_LINK`) |
| `POST` | `/auth/accept-invite` 🌐 | `{ "token", "password" }` | `201 { data: user }` + session cookie |
| `GET` | `/team` | | `200 { data: { members, invites } }` (invites: owner only) |
| `POST` | `/team/invites` | `{ "email", "name" }` (owner only) | `201 { data: { invite, inviteUrl, emailSent } }` (`409 EMAIL_TAKEN`) |
| `DELETE` | `/team/invites/:id` | (owner only) | `204` |
| `DELETE` | `/team/members/:id` | (owner only) | `204` (`409 CANNOT_REMOVE_OWNER`) |
| `GET` | `/settings` | | `200 { data: { name, description, salesEmails, followUpsEnabled, followUpDelaysMinutes, formKey, formUrl, hostedFormUrl }, aiEnabled, aiUsage: { used, limit, month } }` |
| `PATCH` | `/settings` | any of those fields except `formKey`/`formUrl` (owner only) | `200`, same shape. Up to 5 emails and 3 follow-ups, in increasing order, each ≤ 30 days |
| `POST` | `/settings/api-key` | (owner only) | `200 { data: { apiKey } }`: shown once; the old key stops working |
| `GET` | `/automation-events` | `page`, `limit`, `status`, `leadId` | `200 { data: [...], pagination }` |
| `POST` | `/automation-events/:eventId/retry` | | `200` (FAILED jobs only, else `409 NOT_RETRYABLE`) |

```bash
KEY=<your company's API key>
FORM=<your company's form key>

# Create, like a website form does (public)
curl -X POST http://localhost:5000/api/forms/$FORM/leads -H 'Content-Type: application/json' -d '{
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

## Lead form link (no website needed)

Every company gets a ready-made enquiry page at **`/f/<form key>`**: its name and description, and a short form (name, phone with country code, email, what they're looking for). Share the link anywhere: Instagram bio, WhatsApp, Facebook, a QR code, an email signature. **Settings → Your lead form link** has it, with Copy and Open.

Add `?source=instagram` (or `facebook`, `whatsapp`, `google_ads`, `referral`…) to see in Stats which channel each lead came from; Settings lists a link per channel. Without it, or with an unknown value, leads are saved as `WEBSITE`.

The page is served by the backend (`backend/src/routes/hostedForm.routes.js`, HTML built in code) and sends to the same `/api/forms/<form key>/leads` as the website form, so the same rate limit, duplicate check, AI score and alerts apply. Links use `PUBLIC_BASE_URL`, so set it to the live address.

## Connecting a website form

The easy way: **Settings → Get leads from your website → Copy form code**, and paste it into any page of the website. It's a plain HTML form with a few lines of JavaScript, so it works in most website builders that let you add HTML.

Under the hood, it sends leads to your company's public form endpoint, `/api/forms/<form key>/leads`. Any website may call it (no `CORS_ORIGINS` change needed). To build your own form:

```js
const response = await fetch('https://<your-api>/api/forms/<form key>/leads', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ name, email, phone, source: 'WEBSITE', requirements, budget }),
});
if (response.status === 201) { /* thank you */ }
else if (response.status === 409) { /* already received: also show "thank you" */ }
else if (response.status === 429) { /* too many tries: ask to wait */ }
else { /* 400: show (await response.json()).error.details */ }
```

The form key isn't a secret: it only lets people submit leads to your company. **Never put the API key in website code.** Anyone can read it there, and it opens all of your company's leads.

## Security

| What | How |
|---|---|
| **Dashboard** | Email + password login, `httpOnly` session cookie, CSRF origin check, login rate limit (see [Users and login](#users-and-login)) |
| **Companies** | Every query filters by the caller's company; another company's ids answer `404`. Tested by `npm test` |
| **Admin endpoints** (read/edit leads, re-score, jobs) | Need a logged-in session or the company's API key (`X-API-Key`). Only a SHA-256 hash of the key is stored |
| **Website forms** (public, `/api/forms/<form key>/leads`) | Rate limited per IP: `LEAD_RATE_LIMIT_MAX` per `LEAD_RATE_LIMIT_WINDOW_MINUTES` (default 10 per 15 min), then `429` |
| **Settings** | Everyone in the company can see them; changing them or making a new API key is owner-only (`403 OWNER_ONLY`) |
| **Browsers on other sites** | Website forms (`/api/forms/...`) accept any site: they're public anyway, without cookies or keys. The rest of the API is blocked unless the site is in `CORS_ORIGINS`. (CORS only affects browsers; servers, curl and Postman aren't limited by it, which is why the API key still matters) |

Known limits:
- Rate-limit counts live in memory: they reset on restart and aren't shared between several API instances. Behind a proxy (nginx, a load balancer, most hosting platforms), set `TRUST_PROXY=true`, otherwise every visitor looks like the proxy's IP and they share one limit.
- All companies send from the same address (`MAIL_FROM`), shown as "<Company> via LeadFlow", and leads' replies go to the shared inbox (`MAIL_REPLY_TO`). The "replied!" alert tells the company; it doesn't include the reply's text yet.
- Reply detection's fallback (matching the sender's address, when the reply doesn't quote our email) picks the newest lead with that email across all companies.
- `owner` and `member` roles are stored but not enforced yet.
- A `409 DUPLICATE_LEAD` answer tells the caller that this email or phone was already submitted recently.

## Background jobs

Creating a lead saves the lead **and** its jobs in the `automationevents` collection, then returns. A dispatcher in the same process runs due jobs every `OUTBOX_POLL_INTERVAL_MS`.

**On Vercel** there is no process running between requests, so `backend/src/vercel.js` runs due jobs right after every change (after the response is sent), and a scheduler calls `GET /api/cron/tick` (header `Authorization: Bearer <CRON_SECRET>`) every minute to run follow-ups that came due and check the inbox. Jobs are claimed atomically, so overlapping runs never handle a job twice. See [DEPLOY.md](DEPLOY.md).



```
job PENDING → run handler → success → DELIVERED (with a short result note, e.g. "score 85 (HOT)")
                          → error   → PENDING again, retry in 15s, 30s, 1m, 2m … (max 1h between tries)
                                      after OUTBOX_MAX_ATTEMPTS → FAILED (press Retry or call the retry API)
```

| Job | When | What it does |
|---|---|---|
| `lead.notify_sales` | right away | Emails the lead's details to the company's alert emails (Settings). Skipped when there are none |
| `lead.score` | right away (AI on) | OpenAI scores the lead; saves `aiScore: { score 0-100, label, reason, model, scoredAt }` |
| `lead.follow_up` #1, #2, #3 | `createdAt` + each of the company's follow-up delays (AI on, follow-ups on in Settings) | OpenAI writes a short personal email, it's sent to the lead as "<Company> via LeadFlow" and saved in `followUps` |
| `lead.reply_alert` | when a lead replies (reply detection on) | Emails the company's alert emails: "<name> replied!" |

Jobs read the company's settings when they run, so a change applies to jobs already waiting. Turning follow-ups off skips the planned ones too.

If the jobs can't be saved, the lead is removed again and the request fails with 500, so a lead never exists without its jobs. (Transactions would be cleaner, but they need a MongoDB replica set.)

### AI scoring

OpenAI returns a score from 0 to 100 and a one-sentence reason. The label comes from fixed cut-offs in code: **HOT** ≥ 70, **WARM** 40-69, **COLD** < 40. The prompt tells the model to weigh:
- whether a budget is given and realistic for the request
- how specific the requirements are
- urgency or timeline
- how strong the lead source usually is
- whether both email and phone were left

Missing information lowers the score. It's AI judgment guided by these rules, not yet learned from real sales outcomes.

**Monthly AI limit.** Each company can make `AI_MONTHLY_LIMIT` AI calls per calendar month (UTC, default 500; each score or follow-up email is one), so one account can't run up the OpenAI bill. Over the limit, score and follow-up jobs finish as `skipped: monthly AI limit reached` and "Score again" answers `429`. A failed call doesn't count. Settings shows the usage. To give one company a different limit, set `aiMonthlyLimit` on its document in the `companies` collection (0 = no limit). Counts live in `aiusages`, one document per company per month.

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

### Server settings (`backend/.env`)

These are for the whole server. Each company's own settings (name, description, alert emails, follow-ups) are on the dashboard's Settings page.

| Variable | Default | |
|---|---|---|
| `MONGODB_URI` | (required) | `mongodb://localhost:27017/leadflow` |
| `DEMO_MODE` | `false` | Set by `npm run demo`. See [Giving a demo](#giving-a-demo) |
| `DEMO_MONGODB_URI` | `mongodb://localhost:27017/leadflow_demo` | Database used in demo mode |
| `DEMO_FOLLOW_UP_DELAYS_MINUTES` | `1,3` | Follow-up delays in demo mode |
| `API_KEY` | (no longer used) | Only read once by `npm run migrate:companies`, which keeps it as the first company's API key. Each company now has its own key |
| `CORS_ORIGINS` | (empty) | Websites allowed to call the API from the browser, comma-separated |
| `LEAD_RATE_LIMIT_MAX` / `LEAD_RATE_LIMIT_WINDOW_MINUTES` | `10` / `15` | Public lead submissions per IP per window |
| `TRUST_PROXY` | `false` | Set `true` behind a proxy or load balancer |
| `PORT` | `5000` | |
| `DUPLICATE_WINDOW_HOURS` | `24` | `0` = no duplicate check |
| `OUTBOX_POLL_INTERVAL_MS` | `5000` | How often due jobs are picked up |
| `OUTBOX_MAX_ATTEMPTS` | `8` | Then FAILED |
| `CRON_SECRET` | (empty = off) | Serverless hosting only (Vercel): turns on `GET /api/cron/tick`, which needs `Authorization: Bearer <CRON_SECRET>`. See [DEPLOY.md](DEPLOY.md) |
| `OPENAI_API_KEY` | (empty) | Empty = AI off: no score or follow-up jobs are created |
| `OPENAI_MODEL` | `gpt-5.4-mini` | Any chat model that supports JSON schema output |
| `OPENAI_BASE_URL` | `https://api.openai.com/v1` | Only change it to point at a fake or compatible server for testing |
| `AI_MONTHLY_LIMIT` | `500` | AI calls (scores + follow-up emails) per company per month. `0` = no limit. See [AI scoring](#ai-scoring) |
| `SIGNUP_AI_MONTHLY_LIMIT` | `100` | AI limit given to companies that sign up on the website (stored on the company, so raising it later is a database change) |
| `SIGNUP_REQUIRES_APPROVAL` | `true` | `false` = new sign-ups work as soon as the email is confirmed |
| `ADMIN_EMAIL` | (empty = log only) | Gets an email for each confirmed sign-up waiting for approval |
| `BUSINESS_NAME`, `BUSINESS_DESCRIPTION` | | Starting name and description for the first company (`migrate:companies`) and the demo company (`demo:reset`) |
| `FOLLOW_UP_DELAYS_MINUTES` | `1440,4320` | Starting follow-up delays for those companies, in minutes (1 and 3 days) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS` | empty = console | |
| `MAIL_FROM` | `LeadFlow <hello@leadflow.local>` | Sender |
| `SALES_EMAIL` | `sales@leadflow.local` | Starting alert email for those companies. `create-company` uses the owner's email instead |
| `MAIL_REPLY_TO` | (empty = `MAIL_FROM`) | Where leads' replies go. Should be the inbox IMAP reads |
| `PUBLIC_BASE_URL` | `http://localhost:5000` | This backend's public address, used in unsubscribe links |
| `IMAP_HOST` | (empty = reply detection off) | e.g. `imap.gmail.com` |
| `IMAP_PORT`, `IMAP_SECURE` | `993`, `true` | |
| `IMAP_USER`, `IMAP_PASS` | `SMTP_USER`, `SMTP_PASS` | |
| `IMAP_POLL_INTERVAL_MS` | `60000` | How often the inbox is checked |

Variables already set in the shell win over `backend/.env`, which is handy for one-off tests:

```bash
PORT=5056 MONGODB_URI=mongodb://localhost:27017/leadflow_sandbox npm start
```

**Testing tip:** a second backend for experiments must use its own database (e.g. `MONGODB_URI=mongodb://localhost:27017/leadflow_sandbox PORT=5056 npm start`; not `leadflow_test`, which `npm test` wipes). Two backends on the same database share one job queue, so each would run the other's jobs.

Known limits:
- If the app crashes right after sending an email but before saving that it was sent, the retry sends it again.
- Follow-up jobs are created with the lead, so changing the timing in Settings only affects new leads (turning follow-ups off does affect waiting ones).
- A lead created while AI was off never gets AI jobs. Use `POST /leads/:id/score` to score it.

## Testing

### Automated tests

```bash
cd backend && npm test
```

Checks that companies can't see or change each other's leads, jobs and stats through any route, plus settings, serverless hosting, team invites, password reset, the monthly AI limit (`test/team.test.js`) and sign-up (`test/signup.test.js`). Uses its own database (`leadflow_test`, wiped each run; override with `TEST_MONGODB_URI`, whose name must contain `test`).

### Test console (browser)

The old API test console is at **http://localhost:5000/console/** (development only). Paste your company's API key into the key field at the top (it's remembered in that browser). It's a single HTML page (`backend/public/index.html`, plain JavaScript, no build step) for trying the API by hand:
- create leads ("Fill sample" generates a unique email and phone)
- list, search, filter (including by AI label) and sort by AI score
- open a lead to change its status, assignee, priority, budget and requirements
- see its AI score and reason, re-score it, read the follow-up emails sent to it, and whether it replied or unsubscribed
- watch its jobs go from PENDING to DELIVERED (refreshes every 5s) and retry FAILED ones

It's served only when `NODE_ENV` isn't `production`.

### Postman

Import `postman/LeadFlow.postman_collection.json` and `postman/LeadFlow-Local.postman_environment.json`, select **LeadFlow Local**, set its `apiKey` value to your company's API key (don't commit it), and run top to bottom. From the terminal:

```bash
postman collection run postman/LeadFlow.postman_collection.json -e postman/LeadFlow-Local.postman_environment.json \
  --env-var "apiKey=<your company's API key>"
```

## Putting it online

See **[DEPLOY.md](DEPLOY.md)**: Vercel (dashboard and backend), MongoDB Atlas, Gmail or Brevo for email, and cron-job.org for the background jobs. On a normal server (Render, Railway, a VPS), run `npm start` in `backend` instead.

## Startup and shutdown

- **MongoDB unreachable at startup:** the process exits with code 1 after 5 seconds.
- **Missing required variable:** the process exits at once, and the error names the variable.
- **`SIGINT` (Ctrl+C) or `SIGTERM`:** stops accepting connections, finishes requests and the job in progress, closes MongoDB, then exits (forced after 10 seconds).

## Troubleshooting

- **`401 UNAUTHORIZED`:** not logged in, or missing/wrong `X-API-Key`. In the test console, paste your company's API key into the key field.
- **Lost the API key:** only its hash is stored, so it can't be shown again. The owner can make a new one under Settings → API key (the old one stops working).
- **Website form gets `404 FORM_NOT_FOUND`:** the form key in the URL is wrong.
- **Dashboard shows no leads after updating / startup warns "don't belong to a company yet":** run `npm run migrate:companies` once (demo: `npm run demo:reset`).
- **`http://localhost:5000/` shows `NOT_FOUND`:** the dashboard isn't built. Run `cd dashboard && npm install && npm run build`, then restart the backend.
- **Phone can't open `http://<laptop-ip>:5000/demo`:** both must be on the same Wi-Fi, and the laptop firewall must allow port 5000 (`sudo ufw allow 5000/tcp` on Ubuntu). Some guest/office networks block device-to-device traffic; use a phone hotspot instead.
- **Demo: new leads stay "Not scored":** no OpenAI credits. Sample leads from `demo:reset` already have scores.
- **Can't log in / forgot password:** there's no reset page yet. Create a new user with `npm run create-user`, or remove the old one in MongoDB (`db.users.deleteOne({ email: ... })`) and create it again.
- **`403 FORBIDDEN` from the dashboard in development:** use `npm run dev` in `dashboard/` (its proxy sets the right Origin), not a different port.
- **`429 RATE_LIMITED` while testing:** raise `LEAD_RATE_LIMIT_MAX` in `backend/.env`, or restart the backend (counts reset).
- **Website form fails with a CORS error in the browser console:** check the URL is `/api/forms/<form key>/leads` (forms accept any site). Other API calls from a browser need the site's exact origin in `CORS_ORIGINS`.
- **No "new lead" emails:** Settings → New lead alerts is empty (the job result says `skipped: no sales email set`), or `SMTP_HOST` is empty (emails only go to the console).
- **Settings page is read-only:** only the owner can change settings.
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
