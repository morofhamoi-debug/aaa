export function createSettingsMotionController({
  screen,
  trigger = null,
  reducedMotion = () => false,
  setTimer = setTimeout,
  clearTimer = clearTimeout
}) {
  if (!screen) throw new TypeError('Settings screen element is required');

  let closeTimer = null;
  let revealTimer = null;
  let groupsRemaining = 0;

  const clearCloseTimer = () => {
    if (closeTimer !== null) {
      clearTimer(closeTimer);
      closeTimer = null;
    }
  };

  const clearRevealTimer = () => {
    if (revealTimer !== null) {
      clearTimer(revealTimer);
      revealTimer = null;
    }
  };

  const clearReveal = () => {
    clearRevealTimer();
    screen.classList.remove('is-revealing');
    trigger?.classList.remove('is-opening');
    groupsRemaining = 0;
  };

  const finishClose = () => {
    if (!screen.classList.contains('is-closing')) return;
    screen.hidden = true;
    screen.classList.remove('is-opening', 'is-closing', 'is-revealing');
    clearCloseTimer();
    clearReveal();
  };

  const onScreenAnimationEnd = (event) => {
    if (event.target === screen) {
      if (event.animationName === 'settingsScreenEnter') {
        screen.classList.remove('is-opening');
      } else if (event.animationName === 'settingsScreenExit') {
        finishClose();
      }
      return;
    }

    if (event.target.classList?.contains('settings-group')
      && event.animationName === 'settingsGroupReveal'
      && groupsRemaining > 0) {
      groupsRemaining -= 1;
      if (groupsRemaining === 0) {
        screen.classList.remove('is-revealing');
        clearRevealTimer();
      }
    }
  };

  const onTriggerAnimationEnd = (event) => {
    if (event.animationName === 'settingsGearTurn') {
      trigger?.classList.remove('is-opening');
    }
  };

  screen.addEventListener('animationend', onScreenAnimationEnd);
  trigger?.addEventListener('animationend', onTriggerAnimationEnd);

  function open() {
    clearCloseTimer();
    clearReveal();
    screen.hidden = false;
    screen.classList.remove('is-opening', 'is-closing', 'is-revealing');

    if (reducedMotion()) return;

    // Force the visible base state to be committed before the keyframe starts.
    void screen.offsetWidth;
    screen.classList.add('is-opening', 'is-revealing');
    trigger?.classList.add('is-opening');

    groupsRemaining = screen.querySelectorAll('.settings-group').length;
    if (groupsRemaining === 0) screen.classList.remove('is-revealing');

    revealTimer = setTimer(() => {
      screen.classList.remove('is-revealing');
      trigger?.classList.remove('is-opening');
      revealTimer = null;
      groupsRemaining = 0;
    }, 900);
  }

  function close() {
    if (screen.hidden || screen.classList.contains('is-closing')) return false;

    clearReveal();
    clearCloseTimer();

    if (reducedMotion()) {
      screen.hidden = true;
      screen.classList.remove('is-opening', 'is-closing', 'is-revealing');
      return true;
    }

    screen.classList.remove('is-opening', 'is-revealing', 'is-closing');
    void screen.offsetWidth;
    screen.classList.add('is-closing');
    closeTimer = setTimer(finishClose, 520);
    return true;
  }

  function dispose() {
    clearCloseTimer();
    clearReveal();
    screen.removeEventListener('animationend', onScreenAnimationEnd);
    trigger?.removeEventListener('animationend', onTriggerAnimationEnd);
  }

  return { open, close, dispose };
}
