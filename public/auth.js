/**
 * StackRadar account UI: login / signup modal and session logout.
 * Uses the session cookie set by /api/v1/auth/* (HttpOnly, SameSite=Lax).
 */
(function () {
  let authMode = 'login';

  function init() {
    const modal = document.getElementById('auth-modal');
    if (!modal) return;

    const close = modal.querySelector('[data-auth-close]');
    if (close) close.addEventListener('click', closeAuthModal);
    modal.addEventListener('click', (e) => { if (e.target === modal) closeAuthModal(); });

    modal.querySelectorAll('[data-auth-tab]').forEach((btn) => {
      btn.addEventListener('click', () => setAuthMode(btn.dataset.authTab));
    });

    const form = document.getElementById('auth-form');
    if (form) form.addEventListener('submit', submitAuth);

    // Auto-open when the dashboard gate bounced us here (?auth=1) or a nav link asked for it.
    if (new URLSearchParams(window.location.search).has('auth')) openAuthModal();
  }

  function setAuthMode(mode) {
    authMode = mode;
    const isSignup = mode === 'signup';

    const loginTab = document.getElementById('auth-tab-login');
    const signupTab = document.getElementById('auth-tab-signup');
    if (loginTab) loginTab.style.opacity = isSignup ? '0.6' : '1';
    if (signupTab) signupTab.style.opacity = isSignup ? '1' : '0.6';

    const nameField = document.getElementById('auth-name-field');
    if (nameField) nameField.style.display = isSignup ? 'block' : 'none';

    const title = document.getElementById('auth-title');
    if (title) title.textContent = isSignup ? 'Create your account' : 'Sign in';

    const submitBtn = document.getElementById('auth-submit-btn');
    if (submitBtn) submitBtn.querySelector('span').textContent = isSignup ? 'Create account' : 'Sign in';

    const err = document.getElementById('auth-error');
    if (err) err.style.display = 'none';

    const email = document.getElementById('auth-email-input');
    if (email) { email.focus(); email.setAttribute('autocomplete', isSignup ? 'email' : 'username'); }
    const pw = document.getElementById('auth-password-input');
    if (pw) pw.setAttribute('autocomplete', isSignup ? 'new-password' : 'current-password');
  }

  function openAuthModal() {
    const modal = document.getElementById('auth-modal');
    if (!modal) return;
    modal.style.display = 'flex';
    setAuthMode('login');
  }

  function closeAuthModal() {
    const modal = document.getElementById('auth-modal');
    if (modal) modal.style.display = 'none';
    const err = document.getElementById('auth-error');
    if (err) err.style.display = 'none';
  }

  function showAuthError(message) {
    const err = document.getElementById('auth-error');
    if (!err) return;
    err.textContent = message || 'Something went wrong. Please try again.';
    err.style.display = 'block';
  }

  async function submitAuth(e) {
    e.preventDefault();
    const email = document.getElementById('auth-email-input').value.trim();
    const password = document.getElementById('auth-password-input').value;
    const name = (document.getElementById('auth-name-input') || {}).value || '';

    if (!email || password.length < 8) {
      showAuthError('Enter a valid email and a password of at least 8 characters.');
      return;
    }

    const endpoint = authMode === 'signup' ? '/api/v1/auth/signup' : '/api/v1/auth/login';
    const body = authMode === 'signup' ? { email, password, name } : { email, password };
    const submitBtn = document.getElementById('auth-submit-btn');
    if (submitBtn) submitBtn.disabled = true;

    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        showAuthError(json.message || json.error || 'Could not sign in.');
        if (submitBtn) submitBtn.disabled = false;
        return;
      }
      window.location.href = '/dashboard.html';
    } catch (err) {
      showAuthError('Network error — please try again.');
      if (submitBtn) submitBtn.disabled = false;
    }
  }

  async function logout() {
    try {
      await fetch('/api/v1/auth/logout', { method: 'POST', credentials: 'same-origin' });
    } catch (e) { /* best-effort */ }
    window.location.href = '/';
  }

  window.openAuthModal = openAuthModal;
  window.closeAuthModal = closeAuthModal;
  window.setAuthMode = setAuthMode;
  window.logout = logout;

  document.addEventListener('DOMContentLoaded', init);
})();
