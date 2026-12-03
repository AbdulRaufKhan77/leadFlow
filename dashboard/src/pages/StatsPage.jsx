import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { duration, humanize } from '../format.js';

const RANGES = [7, 30, 90];

export default function StatsPage() {
  const [days, setDays] = useState(7);
  const [stats, setStats] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api(`/dashboard/stats?days=${days}`)
      .then((res) => {
        setStats(res.data);
        setError('');
      })
      .catch((err) => setError(err.message));
  }, [days]);

  return (
    <>
      <div className="page-head">
        <h1>Stats</h1>
        <div className="segmented" role="group" aria-label="Time range">
          {RANGES.map((d) => (
            <button key={d} className={d === days ? 'active' : ''} aria-pressed={d === days} onClick={() => setDays(d)}>
              {d} days
            </button>
          ))}
        </div>
      </div>

      {error && <p className="error">{error}</p>}
      {!stats ? (
        <p className="muted">Loading…</p>
      ) : (
        <>
          <div className="tiles">
            <Tile value={stats.totalLeads} label="New leads" />
            <Tile value={duration(stats.medianResponseMinutes)} label="Typical response time" hint={`${stats.contacted} contacted`} />
            <Tile value={stats.recoveredByFollowUps} label="Replied after a follow-up" />
            <Tile value={stats.converted} label="Converted" />
          </div>

          <section className="card">
            <h2>New leads per day</h2>
            <DailyChart perDay={stats.perDay} />
          </section>

          <div className="grid-2">
            <section className="card">
              <h2>AI score</h2>
              <div className="tiles tiles-small">
                {['HOT', 'WARM', 'COLD', 'UNSCORED'].map((label) => (
                  <div key={label} className="tile">
                    <div className="tile-value">{stats.byLabel[label] ?? 0}</div>
                    <div className="tile-label">
                      <span className={`badge score-${label.toLowerCase()}`}>{humanize(label)}</span>
                    </div>
                  </div>
                ))}
              </div>
            </section>
            <section className="card">
              <h2>Where leads come from</h2>
              <BarList counts={stats.bySource} />
            </section>
          </div>

          <section className="card">
            <h2>Status</h2>
            <BarList counts={stats.byStatus} />
          </section>
        </>
      )}
    </>
  );
}

function Tile({ value, label, hint }) {
  return (
    <div className="tile">
      <div className="tile-value">{value}</div>
      <div className="tile-label">{label}</div>
      {hint && <div className="tile-hint">{hint}</div>}
    </div>
  );
}

// Columns, one per day, one series (so no legend: the title names it).
// Hover or focus a column for its exact value; the table below has every value.
function DailyChart({ perDay }) {
  const max = Math.max(1, ...perDay.map((d) => d.leads));
  const top = niceCeil(max);
  // Middle gridline only when it's a whole number (5 -> 0 and 5; 10 -> 0, 5 and 10).
  const ticks = top % 2 === 0 ? [top, top / 2, 0] : [top, 0];
  const label = (day) => new Date(`${day}T00:00:00`).toLocaleDateString([], { month: 'short', day: 'numeric' });

  return (
    <div className="viz">
      <div className="chart">
        <div className="chart-axis">
          {ticks.map((t) => <span key={t} style={{ bottom: `${(t / top) * 100}%` }}>{t}</span>)}
        </div>
        <div className="chart-plot">
          {ticks.map((t) => <div key={t} className="gridline" style={{ bottom: `${(t / top) * 100}%` }} />)}
          {perDay.map((d) => (
            <div key={d.day} className="col" tabIndex={0} aria-label={`${label(d.day)}: ${d.leads} leads`}>
              <div className="col-bar" style={{ height: `${(d.leads / top) * 100}%` }} />
              <div className="tooltip" role="tooltip">
                <strong>{d.leads}</strong> {d.leads === 1 ? 'lead' : 'leads'}
                <br />
                {label(d.day)}
              </div>
            </div>
          ))}
        </div>
      </div>
      <div className="chart-x muted small">
        <span>{label(perDay[0].day)}</span>
        <span>{label(perDay.at(-1).day)}</span>
      </div>
      <details className="table-view">
        <summary className="small">Show as table</summary>
        <table>
          <thead><tr><th>Day</th><th>New leads</th></tr></thead>
          <tbody>
            {perDay.map((d) => <tr key={d.day}><td>{label(d.day)}</td><td>{d.leads}</td></tr>)}
          </tbody>
        </table>
      </details>
    </div>
  );
}

// Horizontal bars, biggest first, each labeled with its value at the tip.
function BarList({ counts }) {
  const rows = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  if (!rows.length) return <p className="muted">No leads in this period.</p>;
  const max = rows[0][1];
  return (
    <ul className="viz barlist">
      {rows.map(([key, value]) => (
        <li key={key} title={`${humanize(key)}: ${value}`}>
          <span className="barlist-label">{humanize(key)}</span>
          <span className="barlist-track">
            <span className="barlist-bar" style={{ width: `${(value / max) * 100}%` }} />
            <span className="barlist-value">{value}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

// Round the axis top up to a clean number: 7 -> 8, 13 -> 15, 42 -> 50.
function niceCeil(value) {
  const step = 10 ** Math.floor(Math.log10(value));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * step >= value) return m * step;
  return 10 * step;
}
