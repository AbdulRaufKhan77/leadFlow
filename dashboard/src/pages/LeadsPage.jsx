import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api } from '../api.js';
import LeadCard from '../components/LeadCard.jsx';
import { humanize, timeAgo } from '../format.js';

const STATUSES = ['NEW', 'CONTACTED', 'QUALIFIED', 'FOLLOW_UP', 'CONVERTED', 'LOST'];
const LABELS = ['HOT', 'WARM', 'COLD'];
const PAGE_SIZE = 20;

// All leads with search and filters. Filters live in the URL (?status=NEW&...),
// so the back button and shared links keep them.
export default function LeadsPage() {
  const [params, setParams] = useSearchParams();
  const [leads, setLeads] = useState([]);
  const [pagination, setPagination] = useState(null);
  const [error, setError] = useState('');
  const [search, setSearch] = useState(params.get('search') ?? '');

  const filters = Object.fromEntries(params.entries());

  async function load(page) {
    try {
      const query = new URLSearchParams({ ...filters, page, limit: PAGE_SIZE });
      const res = await api(`/leads?${query}`);
      setLeads((prev) => (page === 1 ? res.data : [...prev, ...res.data]));
      setPagination(res.pagination);
      setError('');
    } catch (err) {
      setError(err.message);
    }
  }

  // Reload from page 1 whenever the filters in the URL change.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(1); }, [params.toString()]);

  function setFilter(key, value) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  }

  return (
    <>
      <div className="page-head">
        <h1>Leads</h1>
        <Link to="/leads/new" className="button primary">+ Add lead</Link>
      </div>
      <form
        className="filters"
        onSubmit={(e) => {
          e.preventDefault();
          setFilter('search', search.trim());
        }}
      >
        <input type="search" placeholder="Search name, email, phone" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select value={filters.status ?? ''} onChange={(e) => setFilter('status', e.target.value)} aria-label="Status">
          <option value="">All statuses</option>
          {STATUSES.map((s) => <option key={s} value={s}>{humanize(s)}</option>)}
        </select>
        <select value={filters.aiLabel ?? ''} onChange={(e) => setFilter('aiLabel', e.target.value)} aria-label="AI label">
          <option value="">Any AI score</option>
          {LABELS.map((l) => <option key={l} value={l}>{l}</option>)}
        </select>
        <select value={filters.sort ?? 'newest'} onChange={(e) => setFilter('sort', e.target.value === 'newest' ? '' : e.target.value)} aria-label="Sort">
          <option value="newest">Newest first</option>
          <option value="score">Highest AI score</option>
        </select>
      </form>

      {error && <p className="error">{error}</p>}
      {pagination && <p className="muted small">{pagination.total} leads</p>}

      <div className="card-list">
        {leads.map((lead) => (
          <LeadCard key={lead._id} lead={lead} note={`${humanize(lead.status)} · ${timeAgo(lead.createdAt)}`} />
        ))}
      </div>
      {pagination && leads.length === 0 && <div className="card empty">No leads match.</div>}

      {pagination && pagination.page < pagination.totalPages && (
        <button className="secondary load-more" onClick={() => load(pagination.page + 1)}>Load more</button>
      )}
    </>
  );
}
