import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { ScoreBadge, StatusBadge } from '../components/Badges.jsx';
import { dateTime, humanize, money, timeAgo, whatsappLink } from '../format.js';

const STATUSES = ['NEW', 'CONTACTED', 'QUALIFIED', 'FOLLOW_UP', 'CONVERTED', 'LOST'];

export default function LeadPage() {
  const { id } = useParams();
  const { demoMode } = useAuth();
  const [lead, setLead] = useState(null);
  const [jobs, setJobs] = useState([]);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    try {
      const [l, j] = await Promise.all([api(`/leads/${id}`), api(`/automation-events?leadId=${id}&limit=50`)]);
      setLead(l.data);
      setJobs(j.data);
      setError('');
    } catch (err) {
      setError(err.message);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  // Runs an action, shows a short confirmation, and refreshes the lead.
  async function run(action, doneText) {
    try {
      const res = await action();
      if (res?.data?._id) setLead(res.data);
      setMessage(doneText);
      setTimeout(() => setMessage(''), 3000);
      load();
    } catch (err) {
      setError(err.message);
    }
  }

  if (error && !lead) return <p className="error">{error}</p>;
  if (!lead) return <p className="muted">Loading…</p>;

  const logContact = (channel) =>
    run(() => api(`/leads/${id}/contact`, { method: 'POST', body: { channel } }), `Logged: ${CHANNEL_TEXT[channel]}`);

  // Open the phone/WhatsApp/email app first (must happen right inside the click, or
  // browsers block it), then record the contact. Recording it stops automatic follow-ups.
  function contact(channel, href, newTab) {
    if (newTab) window.open(href, '_blank', 'noopener');
    else window.location.href = href;
    logContact(channel);
  }

  return (
    <>
      <Link to="/" className="back">← Back</Link>

      <div className="lead-head">
        <h1>{lead.name}</h1>
        <div className="badges">
          <ScoreBadge aiScore={lead.aiScore} />
          <StatusBadge status={lead.status} />
        </div>
      </div>

      {message && <p className="toast" role="status">{message}</p>}
      {error && <p className="error">{error}</p>}

      <div className="contact-buttons">
        {lead.phone && <button className="btn-call" onClick={() => contact('CALL', `tel:${lead.phone}`)}>📞 Call</button>}
        {lead.phone && <button className="btn-whatsapp" onClick={() => contact('WHATSAPP', whatsappLink(lead.phone), true)}>💬 WhatsApp</button>}
        {lead.email && <button className="btn-email" onClick={() => contact('EMAIL', `mailto:${lead.email}`)}>✉️ Email</button>}
        <button className="secondary" onClick={() => logContact('MEETING')}>🤝 Met in person</button>
      </div>
      <p className="muted small">Contacting a lead from here records it and stops automatic follow-ups.</p>

      <div className="grid-2">
        <section className="card">
          <h2>Details</h2>
          <dl className="details">
            <dt>Email</dt><dd>{lead.email ?? '–'}</dd>
            <dt>Phone</dt><dd>{lead.phone ?? '–'}</dd>
            <dt>Source</dt><dd>{humanize(lead.source)}</dd>
            <dt>Looking for</dt><dd>{lead.requirements ?? '–'}</dd>
            <dt>Budget</dt><dd>{money(lead.budget)}</dd>
            <dt>Type</dt><dd>{lead.businessType ?? '–'}</dd>
            <dt>Arrived</dt><dd>{dateTime(lead.createdAt)}</dd>
            <dt>Last contact</dt><dd>{lead.lastContactedAt ? timeAgo(lead.lastContactedAt) : 'Not yet'}</dd>
          </dl>
          <label className="inline">
            Status
            <select
              value={lead.status}
              onChange={(e) => run(() => api(`/leads/${id}/status`, { method: 'PATCH', body: { status: e.target.value } }), 'Status updated')}
            >
              {STATUSES.map((s) => <option key={s} value={s}>{humanize(s)}</option>)}
            </select>
          </label>
        </section>

        <section className="card">
          <h2>AI score</h2>
          {lead.aiScore?.label ? (
            <>
              <p className="big-score"><ScoreBadge aiScore={lead.aiScore} /></p>
              <p>{lead.aiScore.reason}</p>
              <p className="muted small">Scored {timeAgo(lead.aiScore.scoredAt)}</p>
            </>
          ) : (
            <p className="muted">Not scored yet.</p>
          )}
          <button className="secondary" onClick={() => run(() => api(`/leads/${id}/score`, { method: 'POST' }).then(() => null), 'Re-scoring… refresh in a few seconds')}>
            Score again
          </button>
        </section>
      </div>

      <FollowUps lead={lead} jobs={jobs} onToggle={(stopped) =>
        run(() => api(`/leads/${id}`, { method: 'PATCH', body: { followUpsStopped: stopped } }), stopped ? 'Follow-ups stopped' : 'Follow-ups back on')}
      />

      {demoMode && !lead.repliedAt && (
        <section className="card demo-card">
          <h2>Demo</h2>
          <p className="muted small">
            Pretend the customer answered the follow-up email. Same effect as a real reply: follow-ups stop and sales gets an
            email.
          </p>
          <button
            className="secondary"
            onClick={() => run(() => api(`/demo/leads/${id}/simulate-reply`, { method: 'POST' }), 'Customer replied (simulated)')}
          >
            Simulate customer reply
          </button>
        </section>
      )}

      <Notes onAdd={(text) => run(() => api(`/leads/${id}/notes`, { method: 'POST', body: { text } }), 'Note added')} />

      <Timeline lead={lead} />
    </>
  );
}

// Automatic follow-up emails: what was sent, what's next, and the on/off switch.
function FollowUps({ lead, jobs, onToggle }) {
  const blockedBy = lead.unsubscribedAt
    ? 'The lead unsubscribed.'
    : lead.repliedAt
      ? 'The lead replied, so follow-ups stopped.'
      : lead.lastContactedAt
        ? 'Someone contacted the lead, so follow-ups stopped.'
        : lead.status !== 'NEW'
          ? `Follow-ups only go to NEW leads (this one is ${humanize(lead.status)}).`
          : !lead.email
            ? 'No email address.'
            : null;

  const next = jobs
    .filter((j) => j.eventType === 'lead.follow_up' && j.status === 'PENDING')
    .sort((a, b) => new Date(a.nextAttemptAt) - new Date(b.nextAttemptAt))[0];

  return (
    <section className="card">
      <h2>Automatic follow-ups</h2>
      {blockedBy ? (
        <p className="muted">{blockedBy}</p>
      ) : (
        <>
          <label className="switch">
            <input type="checkbox" checked={!lead.followUpsStopped} onChange={(e) => onToggle(!e.target.checked)} />
            <span>{lead.followUpsStopped ? 'Off for this lead' : 'On'}</span>
          </label>
          {!lead.followUpsStopped && next && <p className="muted small">Next one: {dateTime(next.nextAttemptAt)}</p>}
        </>
      )}

      {lead.followUps?.length > 0 && (
        <div className="emails">
          {lead.followUps.map((f) => (
            <details key={f.number} className="email">
              <summary>
                #{f.number} · {f.subject} <span className="muted small">· {timeAgo(f.sentAt)}</span>
              </summary>
              <pre>{f.body}</pre>
            </details>
          ))}
        </div>
      )}
    </section>
  );
}

function Notes({ onAdd }) {
  const [text, setText] = useState('');
  return (
    <section className="card">
      <h2>Add a note</h2>
      <form
        className="note-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!text.trim()) return;
          onAdd(text.trim());
          setText('');
        }}
      >
        <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. Prefers calls after 6pm" rows={2} />
        <button className="secondary">Save note</button>
      </form>
    </section>
  );
}

// Everything that happened to the lead, newest first.
function Timeline({ lead }) {
  const items = [
    { at: lead.createdAt, text: `Lead arrived from ${humanize(lead.source)}` },
    ...(lead.followUps ?? []).map((f) => ({ at: f.sentAt, text: `Automatic follow-up #${f.number} sent` })),
    ...(lead.repliedAt ? [{ at: lead.repliedAt, text: 'Lead replied to an email', tone: 'good' }] : []),
    ...(lead.unsubscribedAt ? [{ at: lead.unsubscribedAt, text: 'Lead unsubscribed' }] : []),
    ...(lead.activity ?? []).map((a) => ({ at: a.at, text: activityText(a), by: a.by, note: a.type === 'NOTE' })),
  ].sort((a, b) => new Date(b.at) - new Date(a.at));

  return (
    <section className="card">
      <h2>History</h2>
      <ol className="timeline">
        {items.map((item, i) => (
          <li key={i} className={item.tone ? `tl-${item.tone}` : ''}>
            <div className={item.note ? 'tl-note' : ''}>{item.text}</div>
            <div className="muted small">
              {dateTime(item.at)}
              {item.by && ` · ${item.by}`}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

const CHANNEL_TEXT = { CALL: 'Called', WHATSAPP: 'Messaged on WhatsApp', EMAIL: 'Emailed', MEETING: 'Met in person', OTHER: 'Contacted' };

function activityText(a) {
  switch (a.type) {
    case 'CONTACTED':
      return `${CHANNEL_TEXT[a.channel] ?? 'Contacted'}${a.text ? `: ${a.text}` : ''}`;
    case 'STATUS_CHANGED':
      return `Status: ${a.text.split(' -> ').map(humanize).join(' → ')}`;
    case 'NOTE':
      return a.text;
    case 'FOLLOW_UPS_STOPPED':
      return 'Automatic follow-ups turned off';
    case 'FOLLOW_UPS_RESUMED':
      return 'Automatic follow-ups turned back on';
    default:
      return humanize(a.type);
  }
}
