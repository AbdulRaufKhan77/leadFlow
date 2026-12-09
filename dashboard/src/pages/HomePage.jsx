import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import LeadCard, { repliedNote } from '../components/LeadCard.jsx';
import GettingStarted from '../components/GettingStarted.jsx';
import { duration } from '../format.js';

const REFRESH_MS = 10_000; // new leads show up within 10 seconds

// "Who should I talk to right now?" Replied leads first, then HOT, then everyone waiting.
export default function HomePage() {
  const { user } = useAuth();
  const [attention, setAttention] = useState(null);
  const [stats, setStats] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const [a, s] = await Promise.all([api('/dashboard/attention'), api('/dashboard/stats?days=7')]);
        if (cancelled) return;
        setAttention(a.data);
        setStats(s.data);
        setError('');
      } catch (err) {
        if (!cancelled) setError(err.message);
      }
    }
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  if (error && !attention) return <p className="error">{error}</p>;
  if (!attention) return <p className="muted">Loading…</p>;

  const nothingToDo = !attention.replied.length && !attention.hot.length && !attention.waiting.length;

  return (
    <>
      <div className="page-head">
        <h1>Hi {user.name.split(' ')[0]}</h1>
        <Link to="/leads/new" className="button primary">+ Add lead</Link>
      </div>

      {user.role === 'owner' && <GettingStarted user={user} />}

      {stats && (
        <div className="tiles">
          <Tile value={stats.totalLeads} label="New leads (7 days)" />
          <Tile value={duration(stats.medianResponseMinutes)} label="Typical response time" />
          <Tile value={stats.recoveredByFollowUps} label="Brought back by follow-ups" />
        </div>
      )}

      {nothingToDo && <div className="card empty">All caught up. No leads are waiting for you. 🎉</div>}

      <Section
        title="Replied: get back to them now"
        hint="They answered a follow-up email. This is the best moment to call."
        leads={attention.replied}
        note={repliedNote}
        tone="good"
      />
      <Section title="Hot leads, not contacted yet" hint="AI thinks these are most likely to buy." leads={attention.hot} tone="hot" />
      <Section title="Waiting for a first contact" hint="Oldest first." leads={attention.waiting} />
    </>
  );
}

function Tile({ value, label }) {
  return (
    <div className="tile">
      <div className="tile-value">{value}</div>
      <div className="tile-label">{label}</div>
    </div>
  );
}

function Section({ title, hint, leads, note, tone }) {
  if (!leads.length) return null;
  return (
    <section className={`section ${tone ? `section-${tone}` : ''}`}>
      <h2>
        {title} <span className="count">{leads.length}</span>
      </h2>
      <p className="muted small">{hint}</p>
      <div className="card-list">
        {leads.map((lead) => (
          <LeadCard key={lead._id} lead={lead} note={note?.(lead)} />
        ))}
      </div>
    </section>
  );
}
