import { humanize } from '../format.js';

// AI score: "85 HOT". Label is always written out, so it never relies on color alone.
export function ScoreBadge({ aiScore }) {
  if (!aiScore?.label) return <span className="badge">Not scored</span>;
  return (
    <span className={`badge score-${aiScore.label.toLowerCase()}`} title={aiScore.reason}>
      {aiScore.score} {aiScore.label}
    </span>
  );
}

export function StatusBadge({ status }) {
  return <span className={`badge status-${status.toLowerCase()}`}>{humanize(status)}</span>;
}
