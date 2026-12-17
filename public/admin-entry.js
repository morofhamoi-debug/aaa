const adminEntryButton = document.getElementById('openAdminPanelBtn');

// Fail closed immediately; component display rules must never expose this entry.
if (adminEntryButton) {
  adminEntryButton.hidden = true;
  adminEntryButton.setAttribute('aria-hidden', 'true');
}

window.addEventListener('metki:session-ready', (event) => {
  const session = event.detail || {};
  if (adminEntryButton) {
    const isAdmin = session.isAdmin === true;
    adminEntryButton.hidden = !isAdmin;
    adminEntryButton.setAttribute('aria-hidden', String(!isAdmin));
    adminEntryButton.onclick = isAdmin ? () => {
      if (!adminEntryButton.hidden && window.Telegram?.WebApp?.initData) window.location.assign('/admin.html');
    } : null;
  }
  const announcement = session.systemSettings?.announcement;
  if (typeof announcement === 'string' && announcement.trim()) {
    const show = () => window.MetkiApp?.showStatus?.(announcement.trim());
    if (window.MetkiApp?.showStatus) show();
    else window.addEventListener('load', show, { once: true });
  }
});
