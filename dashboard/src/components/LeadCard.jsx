import { Link } from 'react-router';
import { ScoreBadge } from './Badges.jsx';
import { humanize, timeAgo, waitingFor } from '../format.js';

// One lead in a list. `note` is the reason it's listed, e.g. "Replied 5m ago".
export default function LeadCard({ lead, note }) {
  return (
    <Link to={`/leads/${lead._id}`} className="card lead-card">
      <div className="lead-card-top">
        <strong>{lead.name}</strong>
        <ScoreBadge aiScore={lead.aiScore} />
      </div>
      {lead.requirements && <p className="lead-card-req">{lead.requirements}</p>}
      <div className="lead-card-meta muted">
        <span>{humanize(lead.source)}</span>
        <span>{note ?? `Waiting ${waitingFor(lead.createdAt)}`}</span>
      </div>
    </Link>
  );
}

export function repliedNote(lead) {
  return `Replied ${timeAgo(lead.repliedAt)}`;
}
