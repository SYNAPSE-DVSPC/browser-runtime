(() => {
  const path = location.pathname.replace(/\/$/, '') || '/';
  document.querySelectorAll('[data-nav]').forEach(link => {
    if (link.getAttribute('href') === path || (path === '/' && link.getAttribute('href') === '/')) link.setAttribute('aria-current', 'page');
  });
  const year = document.querySelector('[data-year]'); if (year) year.textContent = String(new Date().getFullYear());
})();
