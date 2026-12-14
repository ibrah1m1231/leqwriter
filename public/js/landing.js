// Landing / SEO pages: tiny, deferred, no dependencies.
(function () {
  var doc = document.documentElement;
  // Old app links (/#/history, /#/result/...) now live under /app
  if (location.pathname === '/' && location.hash.indexOf('#/') === 0) { location.replace('/app' + location.hash); return; }
  doc.classList.add('js');

  var store = {
    get: function (k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode */ } },
  };

  // Remember a referral code and first-touch campaign so signup can credit them.
  var params = new URLSearchParams(location.search);
  var ref = (params.get('ref') || '').toUpperCase();
  if (/^[A-Z0-9]{4,16}$/.test(ref)) store.set('frq.ref', ref);
  if (!store.get('frq.utm')) {
    var utm = {};
    ['utm_source', 'utm_medium', 'utm_campaign'].forEach(function (k) { if (params.get(k)) utm[k] = params.get(k).slice(0, 60); });
    if (Object.keys(utm).length) store.set('frq.utm', utm);
  }

  if (store.get('frq.auth')) {
    var nav = document.querySelector('.s-nav [data-app-link]');
    if (nav) nav.textContent = 'Open app';
  }

  function track(type) {
    try {
      fetch('/api/events', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: type }), keepalive: true });
    } catch (e) { /* ignore */ }
  }

  // Reveal the sample grading when it scrolls into view (CSS handles the motion; transform/opacity only).
  var demo = document.querySelector('[data-demo]');
  var pricing = document.getElementById('pricing');
  if (!('IntersectionObserver' in window)) { if (demo) demo.classList.add('in'); return; }
  var io = new IntersectionObserver(function (entries) {
    entries.forEach(function (e) {
      if (!e.isIntersecting) return;
      io.unobserve(e.target);
      if (e.target === demo) { demo.classList.add('in'); track('demo_view'); }
      if (e.target === pricing) track('pricing_view');
    });
  }, { threshold: 0.2 });
  if (demo) io.observe(demo);
  if (pricing) io.observe(pricing);
})();
