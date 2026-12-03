// Small display helpers shared by the pages.

export function timeAgo(date) {
  if (!date) return '';
  const minutes = Math.round((Date.now() - new Date(date)) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  return days < 30 ? `${days}d ago` : new Date(date).toLocaleDateString();
}

// "Waiting 3h": how long a lead has had no answer.
export function waitingFor(date) {
  return timeAgo(date).replace(' ago', '');
}

export function duration(minutes) {
  if (minutes == null) return '–';
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 60 * 24) return `${(minutes / 60).toFixed(1).replace('.0', '')} h`;
  return `${(minutes / 60 / 24).toFixed(1).replace('.0', '')} days`;
}

export function money(value) {
  return value == null ? '–' : value.toLocaleString('en-US');
}

export function dateTime(date) {
  return date ? new Date(date).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '–';
}

// Names that don't follow the simple rule below.
const SPECIAL = { WHATSAPP: 'WhatsApp', GOOGLE_ADS: 'Google Ads', FOLLOW_UP: 'Follow-up', MEETING: 'In person' };

// "LOST" -> "Lost", "REAL_ESTATE" -> "Real estate"
export function humanize(value) {
  if (!value) return '';
  if (SPECIAL[value]) return SPECIAL[value];
  const text = value.replaceAll('_', ' ').toLowerCase();
  return text[0].toUpperCase() + text.slice(1);
}

// WhatsApp wants digits only: +971 50 123 4567 -> 971501234567
export function whatsappLink(phone) {
  return `https://wa.me/${phone.replace(/\D/g, '')}`;
}
