# How to test LeadFlow (about 15 minutes)

Demo mode uses its own database (`leadflow_demo`), so your real leads are never touched. Follow-ups are sent after **1 and 3 minutes** instead of days, so you can watch them happen.

## Step 0: Prepare (once)

1. Make sure MongoDB is running.
2. **Stop your normal `npm run dev`** (Ctrl+C), because demo mode also uses port 5000.
3. Optional: put your `OPENAI_API_KEY` in `backend/.env`. Without it, AI scoring and follow-ups are off. Everything else still works.

## Step 1: Reset the demo data

```bash
cd backend
npm run demo:reset
```

✅ It prints "Added … sample leads". The first time, it also prints the login `demo@leadflow.local` and a password. **Save the password**, because it's shown only once. If you've lost it, run `DEMO_PASSWORD=yourpass npm run demo:reset` once and use that.

## Step 2: Start the backend and the dashboard (two terminals)

```bash
# terminal 1
cd backend && npm run demo

# terminal 2
cd dashboard && npm run dev
```

## Step 3: Log in

Open **http://localhost:5173** and log in with the demo email and password.

✅ The header shows "Demo Advisor · <company name>", and the **Today** page lists sample leads.

## Step 4: Check the Settings page

Open **⚙️ Settings**:

- Put **your own email** in "New lead alerts". Click **Save settings**. ✅ "Saved" appears.
- Check the follow-ups: 1 minute and 3 minutes.

## Step 5: Send a lead like a customer would

**Option A: your lead form link.** In **⚙️ Settings**, under "Your lead form link", click **Open**. Fill in a name, phone or email and what you're looking for, then send. To test channel tracking, open one of the per-channel links instead (e.g. Instagram) and check the lead's source says Instagram.

**Option B: the demo website.**

Open **http://localhost:5000/demo** in a new tab. Fill in a name, your email and what you're looking for (e.g. "3-bed villa, budget 2M"), then send.

✅ It shows a thank-you message.

## Step 6: See it arrive

Go back to the dashboard → **Today**.

✅ The new lead is at the top. With AI on, it gets a **HOT, WARM or COLD** score within a few seconds.
✅ The backend terminal (terminal 1) prints a **[mail]** "new lead" alert. With `SMTP_HOST` empty, emails are printed there instead of sent.

## Step 7: Watch the automatic follow-ups

Wait **1 minute**, and don't touch the lead.

✅ Terminal 1 prints follow-up email 1, written by the AI, with an unsubscribe link. After 3 minutes it prints follow-up 2.

## Step 8: Customer replies

Send a fresh lead from step 5. Open it in the dashboard, then click **Simulate customer reply** (the purple Demo box).

✅ "Customer replied" appears, follow-ups stop, and terminal 1 prints a "… replied!" alert.

## Step 9: Work a lead like a salesperson

On a lead page:

- Click **Call**, **WhatsApp** or **Email**. ✅ The phone dialer, WhatsApp or your email app opens.
- Mark it contacted, add a note, change the status.

✅ Everything appears in the lead's history, and follow-ups stop once someone has contacted the lead.

Then add a lead by hand: on **Today**, click **+ Add lead**. Pretend someone replied to your cold email: enter a name and email, and choose "Email" as the source.

✅ "Send automatic follow-up emails" switches off on its own. After **Add lead**, the lead page opens with follow-ups "Off for this lead", and the lead is on Today.
✅ Adding the same email again says it was already added, with a link to open it.

## Step 10: Test unsubscribe

Copy the unsubscribe link from a follow-up email in terminal 1 and open it in the browser.

✅ A page with the company name confirms it, and that lead gets no more follow-ups.

## Step 11: Check Stats

Open **📊 Stats**.

✅ It shows response time, leads by source, and the leads brought back by follow-ups.

## Step 12: Test on your phone (optional)

Phone and computer must be on the same Wi-Fi. In terminal 2, stop the dashboard and start it with `npm run dev -- --host` (by default it only accepts connections from this computer). Find your computer's IP (`hostname -I`) and open `http://<IP>:5173` on the phone.

✅ The layout fits the screen, and Call/WhatsApp open the phone's apps.

## Step 13: Automated tests (optional, 1 minute)

```bash
cd backend && npm test
```

✅ All tests pass. They use separate test databases.

## When you're done

Press Ctrl+C in both terminals. Then start your normal server again with `npm run dev`. Run `npm run demo:reset` before showing it to anyone, so the data looks fresh.
