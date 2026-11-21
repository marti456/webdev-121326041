import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import GroupResults from './group-results.mjs';
import './styles.css';

const request = async (url, options = {}) => {
  const response = await fetch(url, {
    ...options,
    headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers },
  });
  if (response.status === 204) return null;
  const body = await response.json();
  if (!response.ok) throw new Error(body.error ?? 'The request could not be completed.');
  return body;
};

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
  const [showCreate, setShowCreate] = useState(false);
  const [createGroup, setCreateGroup] = useState({
    course: '',
    topic: '',
    publicSummary: '',
    meetingAt: '',
    capacity: 6,
  });

  const loadGroups = async (filters = {}) => {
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

  useEffect(() => {
    loadGroups();
    request('/api/auth/csrf')
      .then(({ csrfToken: token }) => setCsrfToken(token))
      .catch((requestError) => setError(requestError.message));
    request('/api/auth/me')
      .then(({ user: currentUser }) => setUser(currentUser))
      .catch((requestError) => setError(requestError.message));
  }, []);

  const submitAuth = async (event) => {
    event.preventDefault();
    setLoadingAuth(true);
    setError('');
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
    loadGroups();
  };

  const joinGroup = async (groupId) => {
    setMembershipAction(groupId);
    setError('');
    setNotice('');
    try {
      const result = await request(`/api/groups/${encodeURIComponent(groupId)}/join`, {
        method: 'POST',
        headers: { 'X-CSRF-Token': csrfToken },
      });
      setGroups((current) => current.map((group) => group.id === groupId
        ? { ...group, is_joined: true, remaining_seats: result.group.remaining_seats }
        : group));
      setNotice(result.notice);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setMembershipAction('');
    }
  };

  const leaveGroup = async (groupId) => {
    setMembershipAction(groupId);
    setError('');
    setNotice('');
    try {
      const result = await request(`/api/groups/${encodeURIComponent(groupId)}/join`, {
        method: 'DELETE',
        headers: { 'X-CSRF-Token': csrfToken },
      });
      setGroups((current) => current.map((group) => group.id === groupId
        ? { ...group, is_joined: false, remaining_seats: result.group.remaining_seats }
        : group));
      setNotice(result.notice);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setMembershipAction('');
    }
  };

  const submitCreateGroup = async (event) => {
    event.preventDefault();
    setError('');
    setNotice('');
    try {
      await request('/api/groups', {
        method: 'POST',
        headers: { 'X-CSRF-Token': csrfToken },
        body: JSON.stringify(createGroup),
      });
      setShowCreate(false);
      setCreateGroup({ course: '', topic: '', publicSummary: '', meetingAt: '', capacity: 6 });
      setNotice('Your study group is created.');
      await loadGroups();
    } catch (requestError) {
      setError(requestError.message);
    }
  };

  const linkGoogle = async () => {
    setError('');
    try {
      const result = await request('/api/auth/google/link/start', {
        method: 'POST',
        headers: { 'X-CSRF-Token': csrfToken },
      });
      window.location.assign(result.url);
    } catch (requestError) {
      setError(requestError.message);
    }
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

          {user && <>
            <button className="button button-outline" type="button" onClick={() => setShowCreate(!showCreate)}>
              {showCreate ? 'Close create form' : 'Create a study group'}
            </button>
            {showCreate && <form className="auth-form create-form" onSubmit={submitCreateGroup}>
              <label>Course<input required value={createGroup.course} onChange={(event) => setCreateGroup((value) => ({ ...value, course: event.target.value }))} /></label>
              <label>Topic<input required value={createGroup.topic} onChange={(event) => setCreateGroup((value) => ({ ...value, topic: event.target.value }))} /></label>
              <label>Public summary<textarea required value={createGroup.publicSummary} onChange={(event) => setCreateGroup((value) => ({ ...value, publicSummary: event.target.value }))} /></label>
              <label>Meeting time<input required type="datetime-local" value={createGroup.meetingAt} onChange={(event) => setCreateGroup((value) => ({ ...value, meetingAt: new Date(event.target.value).toISOString() }))} /></label>
              <label>Capacity<input required type="number" min="2" max="20" value={createGroup.capacity} onChange={(event) => setCreateGroup((value) => ({ ...value, capacity: Number(event.target.value) }))} /></label>
              <button className="button button-dark" type="submit">Create group</button>
            </form>}
          </>}

          {error && <p className="feedback error" role="alert">{error}</p>}
          {notice && <p className="feedback success" role="status">{notice}</p>}
          <GroupResults
            groups={groups}
            loading={loadingGroups}
            onClear={clearFilters}
            user={user}
            membershipAction={membershipAction}
            onJoin={joinGroup}
            onLeave={leaveGroup}
          />
        </div>

        <aside className="account-panel" id="account">
          <p className="eyebrow">{user ? 'Welcome back' : 'Make it official'}</p>
          {user
            ? <>
                <h2>You’re in.</h2>
                <p className="panel-copy">Your account is ready. You can browse groups now and more ways to take part are coming soon.</p>
                <div className="signed-in-card"><span className="avatar">{user.email.slice(0, 1).toUpperCase()}</span><div><strong>Signed in</strong><span>{user.email}</span></div></div>
                <button className="button button-outline full-width" type="button" onClick={linkGoogle}>Link Google account</button>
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
