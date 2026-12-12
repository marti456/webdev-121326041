import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import GroupResults from './group-results.mjs';
import './styles.css';

const request = async (url, options = {}) => {
  let response;
  try {
    response = await fetch(url, {
      ...options,
      headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers },
    });
  } catch {
    // The browser's own text here is "Failed to fetch": say what happened and what to do.
    throw new Error('Cannot reach the server. Check your connection and try again.');
  }
  if (response.status === 204) return null;
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error ?? 'The request could not be completed.');
  return body;
};

const formatTime = (iso) => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));

// <input type="datetime-local"> wants "YYYY-MM-DDTHH:mm" in local time, not an ISO string.
const toLocalInput = (iso) => {
  const date = new Date(iso);
  const pad = (number) => String(number).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

const EMPTY_FORM = { course: '', topic: '', publicSummary: '', meetingAt: '', capacity: 6 };

function App() {
  const [groups, setGroups] = useState([]);
  const [course, setCourse] = useState('');
  const [topic, setTopic] = useState('');
  const [user, setUser] = useState(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isRegistering, setIsRegistering] = useState(false);
  const [csrfToken, setCsrfToken] = useState('');
  const [loadingGroups, setLoadingGroups] = useState(true);
  const [loadingAuth, setLoadingAuth] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [membershipAction, setMembershipAction] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState('');
  const [groupForm, setGroupForm] = useState(EMPTY_FORM);
  const [suggestions, setSuggestions] = useState({ state: 'idle' });
  const [myGroups, setMyGroups] = useState({ state: 'idle', items: [] });
  const [mcpToken, setMcpToken] = useState('');
  const [googleEnabled, setGoogleEnabled] = useState(false);
  const [authError, setAuthError] = useState('');
  const [googleStarting, setGoogleStarting] = useState(false);

  const loadGroups = async (filters = { course, topic }) => {
    setLoadingGroups(true);
    setError('');
    const params = new URLSearchParams();
    if (filters.course) params.set('course', filters.course);
    if (filters.topic) params.set('topic', filters.topic);
    try {
      const result = await request(`/api/groups?${params}`);
      setGroups(result.groups);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setLoadingGroups(false);
    }
  };

  const loadMyGroups = async () => {
    setMyGroups({ state: 'loading', items: [] });
    try {
      const result = await request('/api/me/groups');
      setMyGroups({ state: 'done', items: result.groups });
    } catch (requestError) {
      setMyGroups({ state: 'error', items: [], error: requestError.message });
    }
  };

  useEffect(() => {

    request('/api/auth/csrf')
      .then(({ csrfToken: token }) => setCsrfToken(token))
      .catch((requestError) => setError(requestError.message));
    request('/api/auth/me')
      .then(({ user: currentUser }) => setUser(currentUser))
      .catch((requestError) => setError(requestError.message));
    request('/api/auth/config')
      .then((config) => setGoogleEnabled(config.googleEnabled))
      .catch(() => setGoogleEnabled(false));

    // Google sends the student back to /?google=... or /?auth_error=...: say what happened,
    // then clean the address so a reload does not repeat the message.
    const params = new URLSearchParams(window.location.search);
    if (params.get('auth_error')) setAuthError(params.get('auth_error'));
    if (params.get('google') === 'signed_in') setNotice('You are signed in with Google.');
    if (params.get('google') === 'linked') setNotice('Your Google account is linked.');
    if (params.has('auth_error') || params.has('google')) window.history.replaceState(null, '', window.location.pathname);
  }, []);

  // Signing in or out changes what the lists show: joined and owned flags, and My groups.
  useEffect(() => {
    if (user) {
      loadMyGroups();
    } else {
      setMyGroups({ state: 'idle', items: [] });
      setSuggestions({ state: 'idle' });
      setMcpToken('');
    }
    loadGroups();
  }, [user]);

  const submitAuth = async (event) => {
    event.preventDefault();
    setLoadingAuth(true);
    setError('');
    setAuthError('');
    setNotice('');
    try {
      const path = isRegistering ? '/api/auth/register' : '/api/auth/login';
      const result = await request(path, {
        method: 'POST',
        headers: { 'X-CSRF-Token': csrfToken },
        body: JSON.stringify({ email, password }),
      });
      setUser(result.user);
      setCsrfToken(result.csrfToken);
      setPassword('');
      setNotice(isRegistering ? 'Your account is ready.' : 'You are signed in.');
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setLoadingAuth(false);
    }
  };

  const signOut = async () => {
    setError('');
    try {
      await request('/api/auth/logout', {
        method: 'POST',
        headers: { 'X-CSRF-Token': csrfToken },
      });
      setUser(null);
      const result = await request('/api/auth/csrf');
      setCsrfToken(result.csrfToken);
      setNotice('You are signed out.');
    } catch (requestError) {
      setError(requestError.message);
    }
  };

  const filterGroups = (event) => {
    event.preventDefault();
    loadGroups({ course, topic });
  };

  const clearFilters = () => {
    setCourse('');
    setTopic('');

  };

  const changeMembership = async (groupId, method) => {
    setMembershipAction(groupId);
    setError('');
    setNotice('');
    try {
      const result = await request(`/api/groups/${encodeURIComponent(groupId)}/join`, {
        method,
        headers: { 'X-CSRF-Token': csrfToken },
      });
      setGroups((current) => current.map((group) => group.id === groupId
        ? { ...group, is_joined: method === 'POST', remaining_seats: result.group.remaining_seats }
        : group));
      setNotice(result.notice);
      loadMyGroups();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setMembershipAction('');
    }
  };

  const openCreateForm = () => {
    setEditingId('');
    setGroupForm(EMPTY_FORM);
    setShowForm(!showForm || Boolean(editingId));
  };

  const openEditForm = (group) => {
    setEditingId(group.id);
    setGroupForm({
      course: group.course,
      topic: group.topic,
      publicSummary: group.public_summary,
      meetingAt: toLocalInput(group.meeting_at),
      capacity: group.capacity,
    });
    setShowForm(true);
    setNotice('');
  };

  const submitGroupForm = async (event) => {
    event.preventDefault();
    setError('');
    setNotice('');
    try {
      await request(editingId ? `/api/groups/${encodeURIComponent(editingId)}` : '/api/groups', {
        method: editingId ? 'PATCH' : 'POST',
        headers: { 'X-CSRF-Token': csrfToken },
        body: JSON.stringify({ ...groupForm, meetingAt: new Date(groupForm.meetingAt).toISOString() }),
      });
      setShowForm(false);
      setGroupForm(EMPTY_FORM);
      setNotice(editingId ? 'Your changes are saved.' : 'Your study group is created.');
      setEditingId('');
      await loadGroups();
    } catch (requestError) {
      setError(requestError.message);
    }
  };

  const cancelGroup = async (group) => {
    if (!window.confirm(`Cancel "${group.topic}"? Members will no longer see it.`)) return;
    setError('');
    setNotice('');
    try {
      await request(`/api/groups/${encodeURIComponent(group.id)}/cancel`, {
        method: 'POST',
        headers: { 'X-CSRF-Token': csrfToken },
      });
      setNotice('The study group is cancelled.');
      await loadGroups();
      loadMyGroups();
    } catch (requestError) {
      setError(requestError.message);
    }
  };

  const suggestGroups = async () => {
    if (!course.trim()) {
      setSuggestions({ state: 'error', error: 'Type a course in the filters above first.' });
      return;
    }
    setSuggestions({ state: 'loading' });
    try {
      const params = new URLSearchParams({ course });
      if (topic) params.set('topic', topic);
      const result = await request(`/api/groups/recommendations?${params}`);
      setSuggestions({ state: 'done', ...result });
    } catch (requestError) {
      setSuggestions({ state: 'error', error: requestError.message });
    }
  };

  const createMcpToken = async () => {
    setError('');
    try {
      const result = await request('/api/auth/mcp-token', {
        method: 'POST',
        headers: { 'X-CSRF-Token': csrfToken },
      });
      setMcpToken(result.token);
    } catch (requestError) {
      setError(requestError.message);
    }
  };

  // Sends the student to Google. mode "signin" signs in or signs up; "link" attaches Google to
  // the account they are already signed in to.
  const startGoogle = async (mode) => {
    setError('');
    setAuthError('');
    setGoogleStarting(true);
    try {
      const result = await request('/api/auth/google/start', {
        method: 'POST',
        headers: { 'X-CSRF-Token': csrfToken },
        body: JSON.stringify({ mode }),
      });
      window.location.assign(result.url);
    } catch (requestError) {
      setError(requestError.message);
      setGoogleStarting(false);
    }
  };

  const setField = (field) => (event) => {
    const value = field === 'capacity' ? Number(event.target.value) : event.target.value;
    setGroupForm((current) => ({ ...current, [field]: value }));
  };

  return (
    <main className="page-shell">
      <header className="topbar">
        <a className="brand" href="/" aria-label="Study Groups home">
          <span className="brand-mark" aria-hidden="true">S</span>
          <span>Study Groups</span>
        </a>
        {user
          ? <div className="account"><span>{user.email}</span><button className="text-button" onClick={signOut}>Sign out</button></div>
          : <a className="top-link" href="#account">Sign in</a>}
      </header>

      <section className="hero">
        <p className="eyebrow">Learn better, together</p>
        <h1>Find a group that<br /><span>gets your goals.</span></h1>
        <p className="hero-copy">Small, focused study sessions with students on the same course.</p>
        <a className="primary-link" href="#discover">Explore open groups <span aria-hidden="true">↓</span></a>
      </section>

      <section className="content-grid" id="discover">
        <div className="discovery">
          <div className="section-heading">
            <div>
              <p className="eyebrow">Your next study session</p>
              <h2>Open groups</h2>
            </div>
            <span className="result-count">{groups.length} {groups.length === 1 ? 'group' : 'groups'}</span>
          </div>

          <form className="filters" onSubmit={filterGroups}>
            <label>
              Course
              <input value={course} onChange={(event) => setCourse(event.target.value)} placeholder="e.g. Web Development" />
            </label>
            <label>
              Topic
              <input value={topic} onChange={(event) => setTopic(event.target.value)} placeholder="e.g. API testing" />
            </label>
            <div className="filter-actions">
              <button className="button button-dark" type="submit">Find groups</button>
              <button className="text-button" type="button" onClick={clearFilters}>Clear filters</button>
            </div>
          </form>

          {user && <section className="suggestions" aria-labelledby="suggestions-title">
            <div className="section-heading">
              <h2 id="suggestions-title">Suggested for you</h2>
              <button className="button button-outline" type="button" onClick={suggestGroups} disabled={suggestions.state === 'loading'}>
                {suggestions.state === 'loading' ? 'Asking Gemini…' : 'Suggest groups'}
              </button>
            </div>
            <p className="hint">Uses the course and topic from the filters. Gemini picks from the open groups; each pick is a suggestion, not a promise.</p>
            {suggestions.state === 'error' && <p className="feedback error" role="alert">{suggestions.error}</p>}
            {suggestions.state === 'done' && suggestions.fallback && (
              <p className="feedback notice" role="status">Gemini is not available right now, so these are plain course and topic matches.</p>
            )}
            {suggestions.state === 'done' && suggestions.recommendations.length === 0 && (
              <p className="state-card">No open group fits that course yet. Try another course, or create a group.</p>
            )}
            {suggestions.state === 'done' && suggestions.recommendations.length > 0 && (
              <ul className="suggestion-list">
                {suggestions.recommendations.map((item) => (
                  <li key={item.id}>
                    <span className="course-tag">Suggestion</span>
                    <strong>{item.topic}</strong>
                    <span>{item.course} · <time dateTime={item.meeting_at}>{formatTime(item.meeting_at)}</time></span>
                    <p>{item.reason}</p>
                  </li>
                ))}
              </ul>
            )}
          </section>}

          {user && <>
            <button className="button button-outline" type="button" onClick={openCreateForm}>
              {showForm && !editingId ? 'Close create form' : 'Create a study group'}
            </button>
            {showForm && <form className="auth-form create-form" onSubmit={submitGroupForm} aria-label={editingId ? 'Edit study group' : 'Create study group'}>
              <h3>{editingId ? 'Edit your group' : 'New study group'}</h3>
              <label>Course<input required value={groupForm.course} onChange={setField('course')} /></label>
              <label>Topic<input required value={groupForm.topic} onChange={setField('topic')} /></label>
              <label>Public summary<textarea required value={groupForm.publicSummary} onChange={setField('publicSummary')} /></label>
              <label>Meeting time<input required type="datetime-local" value={groupForm.meetingAt} onChange={setField('meetingAt')} /></label>
              <label>Capacity<input required type="number" min="2" max="20" value={groupForm.capacity} onChange={setField('capacity')} /></label>
              <div className="filter-actions">
                <button className="button button-dark" type="submit">{editingId ? 'Save changes' : 'Create group'}</button>
                <button className="text-button" type="button" onClick={() => { setShowForm(false); setEditingId(''); }}>Close</button>
              </div>
            </form>}
          </>}

          {authError && <p className="feedback error" role="alert">{authError}</p>}
          {error && <p className="feedback error" role="alert">{error}</p>}
          {notice && <p className="feedback success" role="status">{notice}</p>}
          <GroupResults
            groups={groups}
            loading={loadingGroups}
            onClear={clearFilters}
            user={user}
            membershipAction={membershipAction}
            onJoin={(groupId) => changeMembership(groupId, 'POST')}
            onLeave={(groupId) => changeMembership(groupId, 'DELETE')}
            onEdit={openEditForm}
            onCancel={cancelGroup}
          />
        </div>

        <aside className="account-panel" id="account">
          <p className="eyebrow">{user ? 'Welcome back' : 'Make it official'}</p>
          {user
            ? <>
                <h2>You’re in.</h2>
                <div className="signed-in-card"><span className="avatar">{user.email.slice(0, 1).toUpperCase()}</span><div><strong>Signed in</strong><span>{user.email}</span></div></div>

                <h3>My groups</h3>
                {myGroups.state === 'loading' && <p className="panel-copy" role="status">Loading your groups…</p>}
                {myGroups.state === 'error' && <p className="feedback error" role="alert">{myGroups.error}</p>}
                {myGroups.state === 'done' && myGroups.items.length === 0 && (
                  <p className="panel-copy">You have not joined a group yet. Pick one from the list and press Join group.</p>
                )}
                {myGroups.state === 'done' && myGroups.items.length > 0 && (
                  <ul className="my-groups">
                    {myGroups.items.map((group) => (
                      <li key={group.id}>
                        <strong>{group.topic}</strong>
                        <span>{group.course} · <time dateTime={group.meeting_at}>{formatTime(group.meeting_at)}</time></span>
                      </li>
                    ))}
                  </ul>
                )}

                {googleEnabled && <button className="button button-outline full-width" type="button" onClick={() => startGoogle('link')} disabled={googleStarting}>
                  {googleStarting ? 'Opening Google…' : 'Link Google account'}
                </button>}
                <button className="button button-outline full-width" type="button" onClick={createMcpToken}>Create MCP token</button>
                {mcpToken && <label className="token-box">
                  Your MCP token. Put it in MCP_TOKEN and keep it like a password.
                  <input readOnly value={mcpToken} onFocus={(event) => event.target.select()} />
                </label>}
              </>
            : <>
                <h2>{isRegistering ? 'Create your account' : 'Sign in to join in'}</h2>
                <p className="panel-copy">Browsing is open to everyone. Create an account to keep your study life together.</p>
                <form className="auth-form" onSubmit={submitAuth}>
                  <label>Email address<input type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required /></label>
                  <label>Password<input type="password" autoComplete={isRegistering ? 'new-password' : 'current-password'} minLength={isRegistering ? 12 : undefined} value={password} onChange={(event) => setPassword(event.target.value)} required /></label>
                  {isRegistering && <p className="hint">Use at least 12 characters.</p>}
                  <button className="button button-dark full-width" type="submit" disabled={loadingAuth || !csrfToken}>
                    {loadingAuth ? 'Please wait…' : isRegistering ? 'Create account' : 'Sign in'}
                  </button>
                </form>
                {googleEnabled && <>
                  <p className="auth-divider"><span>or</span></p>
                  <button className="button button-outline full-width google-button" type="button" onClick={() => startGoogle('signin')} disabled={googleStarting || !csrfToken}>
                    {googleStarting ? 'Opening Google…' : 'Continue with Google'}
                  </button>
                </>}
                <p className="switch-auth">
                  {isRegistering ? 'Already have an account?' : 'New to Study Groups?'}
                  <button className="text-button" onClick={() => setIsRegistering(!isRegistering)}>{isRegistering ? 'Sign in' : 'Create account'}</button>
                </p>
              </>}
        </aside>
      </section>

      <footer><span>Study Groups</span><span>Good things happen when we learn together.</span></footer>
    </main>
  );
}

createRoot(document.getElementById('root')).render(<App />);
