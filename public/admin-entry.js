const adminEntryButton = document.getElementById('openAdminPanelBtn');

window.addEventListener('metki:session-ready', (event) => {
  const session = event.detail || {};
  if (adminEntryButton) {
    adminEntryButton.hidden = session.isAdmin !== true;
    adminEntryButton.addEventListener('click', () => {
      if (window.Telegram?.WebApp?.initData) window.location.assign('/admin.html');
    }, { once: true });
  }
  const announcement = session.systemSettings?.announcement;
  if (typeof announcement === 'string' && announcement.trim()) {
    const show = () => window.MetkiApp?.showStatus?.(announcement.trim());
    if (window.MetkiApp?.showStatus) show();
    else window.addEventListener('load', show, { once: true });
  }
});
