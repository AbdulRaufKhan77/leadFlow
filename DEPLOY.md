# Deploy LeadFlow on Vercel

Everything runs on Vercel: the dashboard as static files, and the backend as one serverless function (`api/index.js`). The settings are in `vercel.json`.

Vercel only runs code while it answers a request. So the background work (AI scores, alert emails, follow-ups, reply checking) runs:

- **straight after every change**, such as a new lead, so alerts and scores arrive within seconds;
- **every minute**, when a free scheduler (cron-job.org) calls `GET /api/cron/tick`. This sends follow-ups when they're due and checks the inbox for replies.

You need 4 free accounts: **GitHub** (you have it), **MongoDB Atlas**, **Vercel** and **cron-job.org**. Allow about 30 minutes.

> **Vercel's free (Hobby) plan is for non-commercial use only.** Testing and showing LeadFlow is fine. Once businesses pay you, move to Vercel Pro ($20/month).

---

## 1. Database: MongoDB Atlas (free)

Vercel can't reach the MongoDB on your computer, so the data needs a cloud database.

1. Sign up at <https://www.mongodb.com/cloud/atlas> and create a **free M0** cluster. Pick a region close to Vercel's default, for example AWS Frankfurt or N. Virginia.
2. **Database Access** → add a user with a long random password.
3. **Network Access** → add `0.0.0.0/0`. Vercel has no fixed IP addresses, so the password protects the database.
4. **Connect → Drivers** → copy the connection string and add the database name `leadflow` before the `?`:
   ```
   mongodb+srv://leadflow:<password>@cluster0.xxxxx.mongodb.net/leadflow?retryWrites=true&w=majority
   ```

**Optional: copy your local data to Atlas.** Otherwise you start empty and create a company in step 4.
```bash
mongodump --uri="mongodb://localhost:27017/leadflow" --out=leadflow-dump
mongorestore --uri="<your Atlas connection string>" leadflow-dump
```

## 2. Email

Pick one:

- **Gmail (simplest for now):** turn on 2-step verification, then create an **App Password** at <https://myaccount.google.com/apppasswords>. Gmail also lets LeadFlow read replies over IMAP, so follow-ups stop when a lead answers. The limit is about 500 emails a day.
- **Brevo (later, with your own domain):** free for 300 emails a day, and delivery is better once SPF and DKIM are set up on your domain.

## 3. Vercel

1. Sign up at <https://vercel.com> with GitHub. Click **Add New → Project** and import the LeadFlow repository.
2. Leave **Root Directory** as the repository root. Vercel reads the build settings from `vercel.json`.
3. Under **Environment Variables**, add these:

| Name | Value |
|---|---|
| `NODE_ENV` | `production` |
| `TRUST_PROXY` | `true` |
| `MONGODB_URI` | The Atlas connection string from step 1 |
| `PUBLIC_BASE_URL` | `https://<your-project>.vercel.app`. Fill it in after the first deploy if you don't know it yet |
| `CRON_SECRET` | A long random string, e.g. from `openssl rand -hex 32` |
| `OPENAI_API_KEY` | Your OpenAI key (the account needs credits) |
| `AI_MONTHLY_LIMIT` | Optional. AI calls per company per month, default `500` (`0` = no limit) |
| `ADMIN_EMAIL` | Your email: you get a message for each new sign-up waiting for approval |
| `SIGNUP_AI_MONTHLY_LIMIT` | Optional. AI limit for companies that sign up, default `100` |
| `SIGNUP_REQUIRES_APPROVAL` | Optional. Default `true`; `false` lets sign-ups in as soon as they confirm their email |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_SECURE` | Gmail: `smtp.gmail.com` / `465` / `true` |
| `SMTP_USER` / `SMTP_PASS` | Your Gmail address / the App Password |
| `MAIL_FROM` | `LeadFlow <your-address@gmail.com>`. It must be the address you log in with |
| `IMAP_HOST` | Gmail: `imap.gmail.com`, so replies are detected. Leave it out to turn reply detection off |

4. Click **Deploy**. When it finishes, copy the address (`https://<your-project>.vercel.app`), set it as `PUBLIC_BASE_URL`, then go to **Deployments → ⋯ → Redeploy**.
5. Check it works: open `https://<your-project>.vercel.app/api/health`. It should show `"status":"ok"`.

## 4. Your company and login

Run this **on your computer**, pointed at Atlas. The Atlas address in front of the command wins over the one in `backend/.env`:

```bash
cd backend
MONGODB_URI="<your Atlas connection string>" npm run create-company -- "Your Company" you@yourcompany.com "Your Name"
```

It asks for a password and prints the form key and the API key. Copy the API key now, because it's shown only once.

If you copied your local data in step 1, skip this step: your company and login are already there.

**New sign-ups** (from the website's **Create your account**) wait for you. When `ADMIN_EMAIL` gets a "New sign-up" email, approve it from your computer:

```bash
cd backend
MONGODB_URI="<Atlas URI>" PUBLIC_BASE_URL=https://<your-project>.vercel.app npm run approve-company            # list
MONGODB_URI="<Atlas URI>" PUBLIC_BASE_URL=https://<your-project>.vercel.app npm run approve-company -- <id>    # approve
```

Approving emails the owner a login link. `-- --reject <id>` deletes a sign-up instead.

## 5. Scheduler: cron-job.org (free, every minute)

1. Sign up at <https://cron-job.org> → **Create cronjob**.
2. URL: `https://<your-project>.vercel.app/api/cron/tick`. Schedule: **every 1 minute**.
3. **Advanced → Headers**, add `Authorization` = `Bearer <your CRON_SECRET>`. Include the word `Bearer` and a space.
4. Save, then click **Test run**. The answer should look like `{"data":{"jobsRun":0,"inbox":"checked"}}`.

`vercel.json` also has a daily Vercel Cron as a backup. Vercel sends the same secret by itself. The free plan allows only one run a day, which is why cron-job.org does the real work.

## 6. Try it

1. Open `https://<your-project>.vercel.app` and log in.
2. **Settings:** put your own email in "New lead alerts", check the follow-up timing, and open **Your lead form link**. Share that link (Instagram bio, WhatsApp…), or copy the website form code. The links use `PUBLIC_BASE_URL`, so if they show `localhost`, set it and redeploy.
3. Paste the form into a test page, or use **+ Add lead**, then follow [TESTING.md](TESTING.md) from step 6. Remember that follow-ups use your real timing (for example 1 day), not the 1 minute of demo mode.

---

## Good to know

- **Update the site:** push to `main` and Vercel deploys again by itself.
- **Logs:** Vercel → your project → **Logs**. Lines starting with `[outbox]` are the background jobs, `[mail]` are emails and `[cron]` is the scheduler.
- **Timing:** follow-ups can be up to 1 minute late, and replies are noticed within about a minute. After a quiet period, the first request can take 1–2 seconds while the function starts up.
- **Rate limit:** the limit on website form submissions is counted per function instance, so it's looser on Vercel than on a single server.
- **Demo mode on Vercel:** make a second Vercel project from the same repository with `DEMO_MODE=true` and `DEMO_MONGODB_URI` pointing to a separate Atlas database (for example `.../leadflow_demo`). Fill it with `DEMO_MODE=true DEMO_MONGODB_URI="<that string>" npm run demo:reset` on your computer.
- **Running on a normal server instead** (Render, Railway, a VPS): use `npm start` in `backend` as before. The job runner and the inbox watcher then run inside the server, and `CRON_SECRET` isn't needed.
