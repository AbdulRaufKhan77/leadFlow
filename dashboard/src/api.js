// Every backend call goes through here.
// The login cookie is sent automatically (same origin), so there is no token to manage.

export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error?.message || `Request failed (HTTP ${status})`);
    this.status = status;
    this.code = body?.error?.code;
    this.details = body?.error?.details;
  }
}

// Returns the parsed JSON body ({ data, ... }), or null for 204.
export async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return null;

  const json = await res.json().catch(() => null);
  if (!res.ok) {
    // Session expired or logged out elsewhere: auth.jsx listens for this and shows the login page.
    if (res.status === 401 && !path.startsWith('/auth/')) window.dispatchEvent(new Event('leadflow:logged-out'));
    throw new ApiError(res.status, json);
  }
  return json;
}
