(function() {
  try {
    const domain = window.location.hostname;
    const path = window.location.pathname;
    
    fetch('/api/v1/visitor/identify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ domain, path })
    }).catch(function() {});
  } catch(e) {}
})();
