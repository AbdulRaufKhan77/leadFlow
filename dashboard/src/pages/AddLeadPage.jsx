import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { api } from '../api.js';
import { humanize } from '../format.js';

// Where a hand-added lead came from. EMAIL first: the most common case is a reply to your own email.
const SOURCES = ['EMAIL', 'WHATSAPP', 'REFERRAL', 'WEBSITE', 'FACEBOOK', 'INSTAGRAM', 'GOOGLE_ADS', 'MANUAL', 'OTHER'];
const SOURCE_TEXT = {
  EMAIL: 'Email (e.g. a reply to your cold email)',
  MANUAL: 'Phone call or walk-in',
  REFERRAL: 'Referral (someone recommended you)',
};

// Add a lead by hand: someone who replied to your email, called, or walked in.
// It gets an AI score and shows up on Today like any other lead.
export default function AddLeadPage() {
  const navigate = useNavigate();
  const [form, setForm] = useState({ name: '', phone: '', email: '', source: '', requirements: '', budget: '' });
  // null = the user hasn't touched the switch yet, so it follows the source (off for email replies).
  const [followUps, setFollowUps] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [duplicateId, setDuplicateId] = useState('');

  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });
  const sendFollowUps = followUps ?? form.source !== 'EMAIL';

  async function save(e) {
    e.preventDefault();
    setError('');
    setDuplicateId('');
    if (!form.phone.trim() && !form.email.trim()) return setError('Add a phone number or an email, so you can reach them.');

    // Only send the fields that were filled in: the API rejects empty strings.
    const body = { name: form.name, source: form.source, followUpsStopped: !sendFollowUps };
    for (const key of ['phone', 'email', 'requirements']) if (form[key].trim()) body[key] = form[key].trim();
    if (form.budget !== '') body.budget = Number(form.budget);

    setBusy(true);
    try {
      const res = await api('/leads', { method: 'POST', body });
      navigate(`/leads/${res.data._id}`);
    } catch (err) {
      if (err.code === 'DUPLICATE_LEAD') {
        setDuplicateId(err.details?.existingLeadId ?? '');
        setError(`This person was already added in the last ${err.details?.duplicateWindowHours ?? 24} hours.`);
      } else {
        setError(Array.isArray(err.details) ? err.details.map((d) => d.message).join('\n') : err.message);
      }
      setBusy(false);
    }
  }

  return (
    <>
      <Link to="/leads" className="back">← Leads</Link>
      <h1>Add a lead</h1>

      <form onSubmit={save}>
        <fieldset disabled={busy} className="plain">
          <section className="card">
            <label>
              Name
              <input value={form.name} onChange={set('name')} maxLength={200} required autoFocus />
            </label>
            <label>
              Phone <span className="hint">With country code, e.g. +971 50 123 4567</span>
              <input type="tel" value={form.phone} onChange={set('phone')} placeholder="+971…" />
            </label>
            <label>
              Email
              <input type="email" value={form.email} onChange={set('email')} />
            </label>
            <label>
              Where did they come from?
              <select value={form.source} onChange={set('source')} required>
                <option value="" disabled>Choose…</option>
                {SOURCES.map((s) => (
                  <option key={s} value={s}>{SOURCE_TEXT[s] ?? humanize(s)}</option>
                ))}
              </select>
            </label>
          </section>

          <section className="card">
            <label>
              What are they looking for? <span className="hint">The AI uses this to score the lead.</span>
              <textarea
                value={form.requirements}
                onChange={set('requirements')}
                maxLength={2000}
                rows={3}
                placeholder="e.g. Replied to our email: wants a 2-bed apartment in Marina, moving in March."
              />
            </label>
            <label>
              Budget <span className="hint">Optional</span>
              <input type="number" min="0" value={form.budget} onChange={set('budget')} />
            </label>
          </section>

          <section className="card">
            <label className="switch">
              <input type="checkbox" checked={sendFollowUps} onChange={(e) => setFollowUps(e.target.checked)} />
              Send automatic follow-up emails
            </label>
            <p className="muted small">
              {sendFollowUps
                ? 'If nobody contacts them, LeadFlow emails them for you (needs an email address). It stops when they reply.'
                : "Off: you're already talking to them. You can switch it on later on the lead's page."}
            </p>
          </section>

          <div className="save-bar">
            <button className="primary">{busy ? 'Adding…' : 'Add lead'}</button>
          </div>
          {error && (
            <p className="error" role="alert" style={{ whiteSpace: 'pre-line' }}>
              {error} {duplicateId && <Link to={`/leads/${duplicateId}`}>Open it</Link>}
            </p>
          )}
        </fieldset>
      </form>
    </>
  );
}
