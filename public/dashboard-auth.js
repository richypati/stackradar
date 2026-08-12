// Auth gate for the developer dashboard. On load, ask the server who we are;
// unauthenticated visitors are redirected to the home page login/signup prompt.
document.addEventListener('DOMContentLoaded', async () => {
  try {
    const res = await fetch('/api/v1/auth/me', { credentials: 'same-origin' });
    if (res.status === 401) {
      window.location.replace('/?auth=1');
    }
  } catch (err) {
    // Offline / server unreachable: leave the page alone rather than trapping the user.
  }
});
