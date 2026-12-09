import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';

// The company's settings. Everyone in the company can see them; only the owner can change them.
export default function SettingsPage() {
  const { user, refreshUser } = useAuth();
  const isOwner = user.role === 'owner';
  const [settings, setSettings] = useState(null);
  const [aiEnabled, setAiEnabled] = useState(true);
  const [aiUsage, setAiUsage] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api('/settings')
      .then((res) => {
        setSettings(res.data);
        setAiEnabled(res.aiEnabled);
        setAiUsage(res.aiUsage);
      })
      .catch((err) => setError(err.message));
  }, []);

  if (error && !settings) return <p className="error">{error}</p>;
  if (!settings) return <p className="muted">Loading…</p>;

  async function saved(res) {
    setSettings(res.data);
    if (res.data.name !== user.companyName) await refreshUser();
  }

  return (
    <>
      <h1>Settings</h1>
      {!isOwner && <p className="card note">Only the owner of {settings.name} can change these settings.</p>}

      <FormLink url={settings.hostedFormUrl} />
      <SettingsForm settings={settings} aiEnabled={aiEnabled} readOnly={!isOwner} onSaved={saved} />
      {aiEnabled && aiUsage && <AiUsage usage={aiUsage} />}
      <Team isOwner={isOwner} currentUserId={user.id} />
      {/* <WebsiteForm formUrl={settings.formUrl} /> */}
      {/* {isOwner && <ApiKey />} */}
    </>
  );
}

// ---------------------------------------------------------------------------
// Business, alerts and follow-ups: one form, one Save button.
// ---------------------------------------------------------------------------

function SettingsForm({ settings, aiEnabled, readOnly, onSaved }) {
  const [name, setName] = useState(settings.name);
  const [description, setDescription] = useState(settings.description);
  const [emails, setEmails] = useState(settings.salesEmails.join('\n'));
  const [followUpsEnabled, setFollowUpsEnabled] = useState(settings.followUpsEnabled);
  const [delays, setDelays] = useState(settings.followUpDelaysMinutes.map(toParts));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  async function save(e) {
    e.preventDefault();
    setError('');
    const salesEmails = emails.split(/[\s,;]+/).filter(Boolean);
    const badEmail = salesEmails.find((email) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email));
    if (badEmail) return setError(`"${badEmail}" doesn't look like an email address.`);

    setBusy(true);
    try {
      const res = await api('/settings', {
        method: 'PATCH',
        body: {
          name,
          description,
          salesEmails,
          followUpsEnabled,
          followUpDelaysMinutes: delays.map(toMinutes),
        },
      });
      await onSaved(res);
      setMessage('Saved');
      setTimeout(() => setMessage(''), 3000);
    } catch (err) {
      setError(err.details?.map((d) => d.message).join('\n') || err.message);
    } finally {
      setBusy(false);
    }
  }

  const setDelay = (i, part) => setDelays(delays.map((d, j) => (j === i ? { ...d, ...part } : d)));

  return (
    <form onSubmit={save}>
      <fieldset disabled={readOnly || busy} className="plain">
        <section className="card">
          <h2>🏢 Your business</h2>
          <label>
            Business name
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} required />
          </label>
          <label>
            What do you sell? <span className="hint">The AI uses this to score leads and write follow-ups.</span>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={1000}
              rows={3}
              placeholder="e.g. We sell and rent villas and apartments in Dubai, mostly to families."
            />
          </label>
        </section>

        <section className="card">
          <h2>🔔 New lead alerts</h2>
          <label>
            Email these people when a lead arrives or replies <span className="hint">One per line, up to 5.</span>
            <textarea value={emails} onChange={(e) => setEmails(e.target.value)} rows={3} placeholder="sales@yourcompany.com" />
          </label>
          {!emails.trim() && <p className="small warn">Nobody gets alerts while this is empty.</p>}
        </section>

        <section className="card">
          <h2>✉️ Automatic follow-ups</h2>
          <p className="muted small">
            When nobody has contacted a lead yet, LeadFlow writes a short personal email and sends it. It stops when the
            lead replies, unsubscribes, or someone on your team contacts them.
          </p>
          {!aiEnabled && <p className="small warn">Follow-ups need the AI, which is off on this server (no OpenAI key).</p>}
          <label className="switch">
            <input type="checkbox" checked={followUpsEnabled} onChange={(e) => setFollowUpsEnabled(e.target.checked)} />
            Send automatic follow-ups
          </label>

          {followUpsEnabled && (
            <div className="delays">
              {delays.map((d, i) => (
                <div key={i} className="delay-row">
                  <span>Follow-up {i + 1} after</span>
                  <input
                    type="number"
                    min="1"
                    value={d.value}
                    onChange={(e) => setDelay(i, { value: e.target.value })}
                    aria-label={`Follow-up ${i + 1}: how long after the lead arrived`}
                    required
                  />
                  <select value={d.unit} onChange={(e) => setDelay(i, { unit: e.target.value })} aria-label="Unit">
                    <option value="minutes">minutes</option>
                    <option value="hours">hours</option>
                    <option value="days">days</option>
                  </select>
                  {delays.length > 1 && (
                    <button
                      type="button"
                      className="icon-button"
                      onClick={() => setDelays(delays.filter((_, j) => j !== i))}
                      aria-label={`Remove follow-up ${i + 1}`}
                      title="Remove"
                    >
                      ✕
                    </button>
                  )}
                </div>
              ))}
              {delays.length < 3 && (
                <button
                  type="button"
                  className="link"
                  onClick={() => setDelays([...delays, toParts(toMinutes(delays.at(-1)) * 2)])}
                >
                  + Add a follow-up
                </button>
              )}
              <p className="muted small">Counted from when the lead arrived. Changes apply to new leads.</p>
            </div>
          )}
        </section>

        {!readOnly && (
          <div className="save-bar">
            <button className="primary" disabled={busy}>{busy ? 'Saving…' : 'Save settings'}</button>
            {message && <span className="toast" role="status">{message}</span>}
          </div>
        )}
        {error && <p className="error" role="alert" style={{ whiteSpace: 'pre-line' }}>{error}</p>}
      </fieldset>
    </form>
  );
}

// 1440 -> { value: 1, unit: 'days' }, 90 -> { value: 90, unit: 'minutes' }
function toParts(minutes) {
  if (minutes % 1440 === 0) return { value: minutes / 1440, unit: 'days' };
  if (minutes % 60 === 0) return { value: minutes / 60, unit: 'hours' };
  return { value: minutes, unit: 'minutes' };
}

function toMinutes({ value, unit }) {
  return Math.round(Number(value) * { minutes: 1, hours: 60, days: 1440 }[unit]);
}

// ---------------------------------------------------------------------------
// AI used this month (scores + follow-up emails), against the company's monthly limit.
// ---------------------------------------------------------------------------

function AiUsage({ usage }) {
  const { used, limit } = usage;
  const percent = limit ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  const month = new Date(`${usage.month}-01T00:00:00Z`).toLocaleDateString(undefined, { month: 'long', timeZone: 'UTC' });
  return (
    <section className="card">
      <h2>🤖 AI this month</h2>
      {limit ? (
        <>
          <p className="small">
            <strong>{used.toLocaleString()}</strong> of {limit.toLocaleString()} AI actions used in {month}{' '}
            <span className="muted">(each score or follow-up email is one)</span>
          </p>
          <div className="meter" role="meter" aria-valuemin={0} aria-valuemax={limit} aria-valuenow={used} aria-label="AI actions used this month">
            <span style={{ width: `${percent}%` }} className={percent >= 100 ? 'full' : percent >= 80 ? 'high' : ''} />
          </div>
          {used >= limit && (
            <p className="small warn">
              The limit is reached: new leads aren't scored and no follow-ups are written until next month.
            </p>
          )}
        </>
      ) : (
        <p className="small"><strong>{used.toLocaleString()}</strong> AI actions used in {month}. No monthly limit.</p>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Team: who can log in. The owner invites by email and can remove members.
// ---------------------------------------------------------------------------

function Team({ isOwner, currentUserId }) {
  const [team, setTeam] = useState(null);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(null); // { email, inviteUrl, emailSent }

  const load = () => api('/team').then((res) => setTeam(res.data)).catch((err) => setError(err.message));
  useEffect(() => {
    load();
  }, []);

  async function invite(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setSent(null);
    try {
      const res = await api('/team/invites', { method: 'POST', body: { name, email } });
      setSent({ email: res.data.invite.email, inviteUrl: res.data.inviteUrl, emailSent: res.data.emailSent });
      setName('');
      setEmail('');
      await load();
    } catch (err) {
      setError(err.details?.map((d) => d.message).join('\n') || err.message);
    } finally {
      setBusy(false);
    }
  }

  async function remove(path, question) {
    if (!window.confirm(question)) return;
    setError('');
    try {
      await api(path, { method: 'DELETE' });
      setSent(null);
      await load();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <section className="card">
      <h2>👥 Team</h2>
      <p className="muted small">
        Everyone here can log in and work your leads. {isOwner ? 'Only you, the owner, can change settings and the team.' : ''}
      </p>
      {!team ? (
        <p className="muted small">{error || 'Loading…'}</p>
      ) : (
        <ul className="team-list">
          {team.members.map((m) => (
            <li key={m.id}>
              <span className="team-who">
                <span>
                  <strong>{m.name}</strong>
                  {m.id === currentUserId && <span className="muted"> (you)</span>}
                </span>
                <span className="muted small">{m.email}</span>
              </span>
              <span className="badge">{m.role === 'owner' ? 'Owner' : 'Member'}</span>
              {isOwner && m.role !== 'owner' && (
                <button type="button" className="link danger" onClick={() => remove(`/team/members/${m.id}`, `Remove ${m.name}? They are logged out right away.`)}>
                  Remove
                </button>
              )}
            </li>
          ))}
          {team.invites.map((i) => (
            <li key={i.id}>
              <span className="team-who">
                <strong>{i.name}</strong>
                <span className="muted small">{i.email}</span>
              </span>
              <span className="badge pending-badge">Invited</span>
              <button type="button" className="link danger" onClick={() => remove(`/team/invites/${i.id}`, `Cancel the invite for ${i.email}? The link stops working.`)}>
                Cancel
              </button>
            </li>
          ))}
        </ul>
      )}

      {isOwner && (
        <form className="invite-form" onSubmit={invite}>
          <h3>Invite a teammate</h3>
          <div className="invite-fields">
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" aria-label="Name" maxLength={100} required />
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email" aria-label="Email" required />
            <button className="primary" disabled={busy}>{busy ? 'Sending…' : 'Send invite'}</button>
          </div>
          <p className="muted small">They get an email with a link to choose their password. The link works for 7 days.</p>
        </form>
      )}

      {sent && (
        <div className="invite-sent" role="status">
          <p className="small">
            {sent.emailSent ? `✓ Invite emailed to ${sent.email}.` : `The email to ${sent.email} couldn't be sent.`} You can also send
            them this link yourself (WhatsApp, chat):
          </p>
          <div className="copy-line">
            <code>{sent.inviteUrl}</code>
            <CopyButton text={sent.inviteUrl} label="Copy" />
          </div>
        </div>
      )}
      {error && <p className="error" role="alert" style={{ whiteSpace: 'pre-line' }}>{error}</p>}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Lead form page hosted by LeadFlow: a link to share anywhere, no website needed.
// ---------------------------------------------------------------------------

// ?source=... lets Stats show which channel each lead came from.
const CHANNELS = [
  ['instagram', 'Instagram bio or story'],
  ['facebook', 'Facebook page or post'],
  ['whatsapp', 'WhatsApp status or chats'],
  ['google_ads', 'Google Ads'],
];

function FormLink({ url }) {
  return (
    <section className="card">
      <h2>🔗 Your lead form link</h2>
      <p className="muted small">
        A ready-made enquiry page with your business name. Share it anywhere: Instagram bio, WhatsApp, Facebook, a QR
        code, an email signature. No website needed. Enquiries land here like any other lead.
      </p>
      <div className="copy-line">
        <code>{url}</code>
        <CopyButton text={url} label="Copy" />
        <a className="button secondary" href={url} target="_blank" rel="noreferrer">Open</a>
      </div>
      <details className="more">
        <summary>One link per channel, to see in Stats where leads come from</summary>
        {CHANNELS.map(([source, text]) => (
          <div key={source} className="copy-line">
            <span className="small">{text}</span>
            <code>{`${url}?source=${source}`}</code>
            <CopyButton text={`${url}?source=${source}`} label="Copy" />
          </div>
        ))}
      </details>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Website form: the URL and a ready-to-paste HTML form.
// ---------------------------------------------------------------------------

function WebsiteForm({ formUrl }) {
  const snippet = formSnippet(formUrl);
  return (
    <section className="card">
      <h2>🌐 Get leads from your website</h2>
      <p className="muted small">
        Paste this into any page of your website. Enquiries land here in LeadFlow, get an AI score, and your team gets an
        email. It works on any website builder that lets you add HTML.
      </p>
      <textarea className="code" readOnly value={snippet} rows={8} onFocus={(e) => e.target.select()} />
      <div className="row-actions">
        <CopyButton text={snippet} label="Copy form code" />
      </div>
      <details className="more">
        <summary>For developers: the form address</summary>
        <p className="small muted">
          Send a <code>POST</code> with JSON: <code>name</code>, <code>source</code> (e.g. <code>WEBSITE</code>), and{' '}
          <code>email</code> or <code>phone</code> (+971…). Optional: <code>requirements</code>, <code>budget</code>,{' '}
          <code>businessType</code>. Works from any website.
        </p>
        <div className="copy-line">
          <code>{formUrl}</code>
          <CopyButton text={formUrl} label="Copy" />
        </div>
      </details>
    </section>
  );
}

function formSnippet(formUrl) {
  return `<form id="leadflow-form">
  <input name="name" placeholder="Your name" required>
  <input name="email" type="email" placeholder="Email">
  <input name="phone" type="tel" placeholder="Phone, e.g. +971501234567">
  <textarea name="requirements" placeholder="What are you looking for?"></textarea>
  <button type="submit">Send</button>
  <p id="leadflow-message"></p>
</form>
<script>
document.getElementById('leadflow-form').addEventListener('submit', async function (e) {
  e.preventDefault();
  var message = document.getElementById('leadflow-message');
  var lead = { source: 'WEBSITE' };
  new FormData(this).forEach(function (value, key) { if (value.trim()) lead[key] = value.trim(); });
  if (!lead.email && !lead.phone) { message.textContent = 'Please leave an email or a phone number.'; return; }
  var res = await fetch('${formUrl}', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(lead)
  });
  if (res.status === 201 || res.status === 409) { this.reset(); message.textContent = 'Thank you! We will be in touch soon.'; }
  else message.textContent = 'Please check your details and try again.';
});
</script>`;
}

// ---------------------------------------------------------------------------
// API key (owner only): make a new one. It's shown once.
// ---------------------------------------------------------------------------

function ApiKey() {
  const [apiKey, setApiKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function rotate() {
    const ok = window.confirm('Make a new API key? The current key stops working right away, so update any scripts that use it.');
    if (!ok) return;
    setBusy(true);
    setError('');
    try {
      const res = await api('/settings/api-key', { method: 'POST' });
      setApiKey(res.data.apiKey);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card">
      <h2>🔑 API key</h2>
      <p className="muted small">
        For your own scripts, Zapier or Postman: send it as the <code>X-API-Key</code> header. It gives full access to
        your leads, so never put it in website code. Only the owner sees this section.
      </p>
      {apiKey ? (
        <>
          <p className="small warn">Copy it now. For your security it won't be shown again.</p>
          <div className="copy-line">
            <code>{apiKey}</code>
            <CopyButton text={apiKey} label="Copy" />
          </div>
        </>
      ) : (
        <button className="secondary" onClick={rotate} disabled={busy}>
          {busy ? 'Creating…' : 'Create a new API key'}
        </button>
      )}
      {error && <p className="error">{error}</p>}
    </section>
  );
}

function CopyButton({ text, label }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt('Copy this:', text); // clipboard blocked (e.g. plain http on another device)
    }
  }
  return (
    <button type="button" className="secondary" onClick={copy}>
      {copied ? '✓ Copied' : label}
    </button>
  );
}
