// Auth gate for the developer dashboard. On load, ask the server who we are;
// unauthenticated visitors are redirected to the home page login/signup prompt.
// Exception: an anonymous buyer returning from Stripe lands on
// /dashboard.html?session_id=... — the gate must NOT redirect them so app.js
// can provision their paid key.
document.addEventListener('DOMContentLoaded', async () => {
  const returningFromCheckout = new URLSearchParams(window.location.search).has('session_id');
  if (returningFromCheckout) return;
  try {
    const res = await fetch('/api/v1/auth/me', { credentials: 'same-origin' });
    if (res.status === 401) {
      window.location.replace('/?auth=1');
    }
  } catch (err) {
    // Offline / server unreachable: leave the page alone rather than trapping the user.
  }
});
