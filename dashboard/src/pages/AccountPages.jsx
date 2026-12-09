import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';

// Sign-up, and the pages reached from an email (logged in or not): confirm email, forgot
// password, reset password, join a team. They use the login page's card layout.

const MIN_PASSWORD_LENGTH = 10;

// The token from ?token=..., then removed from the address bar, so it doesn't stay in the
// browser history or get shared by copying the address.
function useLinkToken() {
  const [token] = useState(() => new URLSearchParams(window.location.search).get('token') ?? '');
  useEffect(() => {
    if (window.location.search) window.history.replaceState(null, '', window.location.pathname);
  }, []);
  return token;
}

function Card({ title, children }) {
  return (
    <div className="login">
      <div className="card login-card">
        <h1>LeadFlow</h1>
        <h2 className="login-subtitle">{title}</h2>
        {children}
      </div>
    </div>
  );
}

// Asks for the new password twice. onSubmit(password) throws to show an error.
// `children`: more fields above the password (the sign-up form's).
function PasswordForm({ button, busyText = 'Saving…', onSubmit, children }) {
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setError('');
    if (password.length < MIN_PASSWORD_LENGTH) return setError(`Use at least ${MIN_PASSWORD_LENGTH} characters.`);
    if (password !== repeat) return setError("The two passwords don't match.");
    setBusy(true);
    try {
      await onSubmit(password);
    } catch (err) {
      setError(err.details?.map((d) => d.message).join('\n') || err.message);
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit}>
      {children}
      <label>
        {children ? 'Password' : 'New password'} <span className="hint">At least {MIN_PASSWORD_LENGTH} characters.</span>
        <input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required autoFocus={!children} />
      </label>
      <label>
        Repeat it
        <input type="password" autoComplete="new-password" value={repeat} onChange={(e) => setRepeat(e.target.value)} required />
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="primary" disabled={busy}>{busy ? busyText : button}</button>
    </form>
  );
}

export function SignupPage() {
  const [companyName, setCompanyName] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [sentTo, setSentTo] = useState('');

  if (sentTo) {
    return (
      <Card title="Check your email">
        <p role="status">
          We sent a link to <strong>{sentTo}</strong>. Open it to confirm your email address. It works for 24 hours.
        </p>
        <p className="muted small">
          Nothing there? Check your spam folder, or sign up again with the same email to get a new link.
        </p>
        <Link className="login-back" to="/">← LeadFlow home</Link>
      </Card>
    );
  }

  return (
    <Card title="Create your LeadFlow account">
      <p className="muted small">For business owners. Your team joins later through an invite from you.</p>
      <PasswordForm
        button="Create account"
        busyText="Creating…"
        onSubmit={async (password) => {
          await api('/auth/signup', { method: 'POST', body: { companyName, name, email, password } });
          setSentTo(email.trim());
        }}
      >
        <label>
          Business name
          <input value={companyName} onChange={(e) => setCompanyName(e.target.value)} maxLength={100} autoComplete="organization" required autoFocus />
        </label>
        <label>
          Your name
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} autoComplete="name" required />
        </label>
        <label>
          Email <span className="hint">You'll log in with it.</span>
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />
        </label>
      </PasswordForm>
      <p className="login-signup small">Already have an account? <Link to="/login">Log in</Link></p>
      <Link className="login-back" to="/">← Back to home</Link>
    </Card>
  );
}

// Opened from the confirmation email. Confirms at once (no button to press).
export function VerifyEmailPage() {
  const token = useLinkToken();
  const { signedIn } = useAuth();
  const navigate = useNavigate();
  const [result, setResult] = useState(null);
  const [error, setError] = useState(token ? '' : 'This link is incomplete. Open it straight from the email.');
  const started = useRef(false); // the link works once: don't send it twice (React dev mode runs effects twice)

  useEffect(() => {
    if (!token || started.current) return;
    started.current = true;
    api('/auth/verify-email', { method: 'POST', body: { token } })
      .then((res) => {
        if (res.data.status === 'active') {
          signedIn({ data: res.data.user, demoMode: res.demoMode });
          navigate('/', { replace: true });
        } else {
          setResult(res.data);
        }
      })
      .catch((err) => setError(err.message));
  }, [token, signedIn, navigate]);

  if (error) {
    return (
      <Card title="Confirm your email">
        <p className="error">{error}</p>
        <Link className="login-back" to="/signup">Sign up again for a new link</Link>
      </Card>
    );
  }
  if (!result) return <div className="center muted">Confirming…</div>;

  return (
    <Card title="Email confirmed ✓">
      <p role="status">
        Thanks! <strong>{result.companyName}</strong> is now waiting for approval. We check new accounts by hand and
        will email you as soon as yours is ready, usually within a day.
      </p>
      <Link className="login-back" to="/">← LeadFlow home</Link>
    </Card>
  );
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await api('/auth/forgot-password', { method: 'POST', body: { email } });
      setMessage(res.data.message);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="Forgot your password?">
      {message ? (
        <p role="status">
          {message} Check your inbox (and spam folder). The link works for 1 hour.
        </p>
      ) : (
        <form onSubmit={submit}>
          <p className="muted">Enter your login email and we'll send you a link to choose a new password.</p>
          <label>
            Email
            <input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
          </label>
          {error && <p className="error" role="alert">{error}</p>}
          <button className="primary" disabled={busy}>{busy ? 'Sending…' : 'Send reset link'}</button>
        </form>
      )}
      <Link className="login-back" to="/login">← Back to login</Link>
    </Card>
  );
}

export function ResetPasswordPage() {
  const token = useLinkToken();
  const [doneEmail, setDoneEmail] = useState('');

  if (!token) {
    return (
      <Card title="Reset password">
        <p className="error">This link is incomplete. Open it straight from the email, or ask for a new one.</p>
        <Link className="login-back" to="/forgot-password">Ask for a new link</Link>
      </Card>
    );
  }

  return (
    <Card title="Choose a new password">
      {doneEmail ? (
        <>
          <p role="status">✓ Password changed for {doneEmail}. For your safety you've been logged out on every device.</p>
          <Link className="button primary" to="/login">Log in</Link>
        </>
      ) : (
        <>
          <PasswordForm
            button="Save new password"
            onSubmit={async (password) => {
              const res = await api('/auth/reset-password', { method: 'POST', body: { token, password } });
              setDoneEmail(res.data.email);
            }}
          />
          <Link className="login-back" to="/forgot-password">Link expired? Ask for a new one</Link>
        </>
      )}
    </Card>
  );
}

export function AcceptInvitePage() {
  const token = useLinkToken();
  const { user, signedIn } = useAuth();
  const navigate = useNavigate();
  const [invite, setInvite] = useState(null);
  const [error, setError] = useState(token ? '' : 'This link is incomplete. Open it straight from the email.');

  useEffect(() => {
    if (!token) return;
    api(`/auth/invite?token=${encodeURIComponent(token)}`)
      .then((res) => setInvite(res.data))
      .catch((err) => setError(err.message));
  }, [token]);

  if (error) {
    return (
      <Card title="Join your team">
        <p className="error">{error}</p>
        <p className="muted small">Ask the person who invited you to send a new invite.</p>
        <Link className="login-back" to="/">← LeadFlow home</Link>
      </Card>
    );
  }
  if (!invite) return <div className="center muted">Loading…</div>;

  return (
    <Card title={`Join ${invite.companyName}`}>
      <p className="muted">
        {invite.invitedBy} invited you, {invite.name}, to work the leads of {invite.companyName}. Your login is{' '}
        <strong>{invite.email}</strong>.
      </p>
      {user && (
        <p className="small warn">
          You're logged in as {user.email}. Joining logs this browser in as {invite.email} instead.
        </p>
      )}
      <PasswordForm
        button="Join the team"
        onSubmit={async (password) => {
          const res = await api('/auth/accept-invite', { method: 'POST', body: { token, password } });
          signedIn(res);
          navigate('/', { replace: true });
        }}
      />
    </Card>
  );
}
