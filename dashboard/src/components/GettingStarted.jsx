import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../api.js';

// First steps for a new company's owner, on the Today page. Each step ticks itself off once
// it's done; the card goes away when all are done, or when the owner hides it.
export default function GettingStarted({ user }) {
  const hiddenKey = `lf_getting_started_hidden_${user.companyId}`;
  const [hidden, setHidden] = useState(() => localStorage.getItem(hiddenKey) === '1');
  const [steps, setSteps] = useState(null);

  useEffect(() => {
    if (hidden) return;
    Promise.all([api('/settings'), api('/team'), api('/leads?limit=1')])
      .then(([settings, team, leads]) =>
        setSteps([
          {
            done: Boolean(settings.data.description.trim()),
            title: 'Describe your business',
            text: 'A sentence on what you sell, so the AI scores leads and writes follow-ups that fit.',
            to: '/settings',
            action: 'Open Settings',
          },
          {
            done: leads.pagination.total > 0,
            title: 'Share your lead form link',
            text: 'Put it in your Instagram bio, WhatsApp or ads. Your first lead ticks this off.',
            to: '/settings',
            action: 'Get the link',
          },
          {
            done: team.data.members.length > 1 || team.data.invites.length > 0,
            title: 'Invite your team',
            text: 'Salespeople get their own login and see every lead.',
            to: '/settings',
            action: 'Invite',
          },
        ]),
      )
      .catch(() => setSteps(null)); // a nice-to-have: never get in the way of the leads
  }, [hidden]);

  if (hidden || !steps || steps.every((s) => s.done)) return null;

  function hide() {
    localStorage.setItem(hiddenKey, '1');
    setHidden(true);
  }

  const doneCount = steps.filter((s) => s.done).length;
  return (
    <section className="card getting-started">
      <div className="gs-head">
        <h2>🚀 Get started <span className="muted small">{doneCount} of {steps.length} done</span></h2>
        <button type="button" className="link" onClick={hide}>Hide</button>
      </div>
      <ol>
        {steps.map((step) => (
          <li key={step.title} className={step.done ? 'done' : ''}>
            <span className="gs-check" aria-hidden="true">{step.done ? '✓' : ''}</span>
            <span className="gs-text">
              <strong>{step.title}</strong>
              <span className="muted small">{step.text}</span>
            </span>
            {step.done ? <span className="sr-only">Done</span> : <Link to={step.to} className="button secondary">{step.action}</Link>}
          </li>
        ))}
      </ol>
    </section>
  );
}
