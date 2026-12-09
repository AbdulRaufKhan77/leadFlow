import { Link } from 'react-router';

// Public home page at / for visitors who are not logged in.
// No sign-up yet: "Request access" opens an email to VITE_CONTACT_EMAIL (set at build time).
// Without that variable the button is hidden and only "Log in" shows.
const CONTACT_EMAIL = import.meta.env.VITE_CONTACT_EMAIL || '';
const accessLink = CONTACT_EMAIL
  ? `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent('LeadFlow access request')}`
  : '';

const PROBLEMS = [
  'Leads come from Instagram, Facebook, WhatsApp and Google Ads, and end up in five different places.',
  'Nobody follows up, or they follow up two days late.',
  'Hot leads get the same attention as time-wasters.',
];

const STEPS = [
  { icon: '🔗', title: 'Share your form link', text: 'One link per channel, so you always know where each lead came from.' },
  { icon: '🤖', title: 'AI scores every lead', text: 'Hot, Warm or Cold, based on what they asked for and their budget.' },
  { icon: '📨', title: 'Follow-ups go out on their own', text: 'Emails on a schedule that stop the moment the lead replies.' },
];

const FEATURES = [
  { icon: '🔔', title: 'Instant sales alerts', text: 'Up to 5 team emails are told the second a lead arrives.' },
  { icon: '🔁', title: 'Smart follow-ups', text: 'Automatic emails on a schedule, stopped when the lead replies.' },
  { icon: '🔥', title: 'Lead scoring', text: 'AI reads each request and ranks it, so you call the best ones first.' },
  { icon: '🧹', title: 'No duplicates', text: 'The same person sending the form twice is caught automatically.' },
  { icon: '✍️', title: 'Add leads by hand', text: 'For cold-email replies or phone calls, follow-ups on or off per lead.' },
  { icon: '📊', title: 'One dashboard', text: 'Every lead, its source, score and status in one place.' },
];

const AUDIENCE = ['Real estate agents', 'Clinics', 'Car dealers', 'Agencies', 'Course sellers', 'Any business running ads'];

// An example of what a new lead looks like in LeadFlow (illustration, not real data).
function LeadPreview() {
  return (
    <div className="lp-preview" aria-hidden="true">
      <div className="lp-preview-head">
        <span className="lp-dot" /> New lead · just now
      </div>
      <div className="lp-preview-name">Sara K.</div>
      <div className="lp-preview-meta">2-bed apartment · budget $350k</div>
      <div className="lp-preview-tags">
        <span className="badge lp-tag-hot">🔥 Hot</span>
        <span className="badge lp-tag-src">Instagram</span>
      </div>
      <ul className="lp-preview-steps">
        <li>✅ Sales team alerted</li>
        <li>✅ Scored by AI</li>
        <li>⏳ Follow-up email in 1 day</li>
      </ul>
    </div>
  );
}

function Actions({ center }) {
  return (
    <div className={center ? 'lp-actions lp-center' : 'lp-actions'}>
      {accessLink && <a className="button primary lp-big" href={accessLink}>Request access</a>}
      <Link className={`button ${accessLink ? 'secondary' : 'primary'} lp-big`} to="/login">Log in</Link>
    </div>
  );
}

export default function LandingPage() {
  return (
    <div className="lp">
      <header className="lp-hero">
        <nav className="lp-nav">
          <span className="brand">LeadFlow</span>
          <Link className="lp-login" to="/login">Log in</Link>
        </nav>
        <div className="lp-hero-body">
          <div>
            <h1>Every lead answered. Every follow-up sent. Automatically.</h1>
            <p className="lp-lead">
              LeadFlow collects leads from your ads and social pages, scores them with AI, alerts your sales
              team, and follows up by email until they reply.
            </p>
            <Actions />
          </div>
          <LeadPreview />
        </div>
      </header>

      <main>
        <section className="lp-section">
          <h2>Sound familiar?</h2>
          <ul className="lp-problems">
            {PROBLEMS.map((p) => <li key={p}>{p}</li>)}
          </ul>
        </section>

        <section className="lp-section">
          <h2>How it works</h2>
          <ol className="lp-steps">
            {STEPS.map((s, i) => (
              <li key={s.title} className="card">
                <span className="lp-step-num">{i + 1}</span>
                <span className="lp-icon" aria-hidden="true">{s.icon}</span>
                <h3>{s.title}</h3>
                <p className="muted">{s.text}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="lp-section">
          <h2>Everything you need, nothing you don't</h2>
          <div className="lp-features">
            {FEATURES.map((f) => (
              <div key={f.title} className="card">
                <span className="lp-icon" aria-hidden="true">{f.icon}</span>
                <h3>{f.title}</h3>
                <p className="muted">{f.text}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="lp-section">
          <h2>Built for</h2>
          <div className="lp-audience">
            {AUDIENCE.map((a) => <span key={a} className="lp-chip">{a}</span>)}
          </div>
        </section>

        <section className="lp-section lp-cta card">
          <h2>Stop losing leads you already paid for.</h2>
          <p className="muted">Set up in 5 minutes: share one link and LeadFlow does the rest.</p>
          <Actions center />
        </section>
      </main>

      <footer className="lp-footer muted small">
        <span>⚡ LeadFlow</span>
        <Link to="/login">Log in</Link>
        <span>© {new Date().getFullYear()}</span>
      </footer>
    </div>
  );
}
