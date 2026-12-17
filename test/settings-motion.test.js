import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createSettingsMotionController } from '../public/settings-motion.js';

const read = (path) => readFile(new URL('../' + path, import.meta.url), 'utf8');
const [html, css, settingsJs, motionJs] = await Promise.all([
  read('public/index.html'),
  read('public/styles.css'),
  read('public/settings.js'),
  read('public/settings-motion.js')
]);

test('the live HTML and settings entry point load the canonical assets', () => {
  assert.match(settingsJs, /from ['"]\.\/settings-motion\.js['"]/);
  assert.match(html, /href=["']\/styles\.css(?:\?[^"']*)?["']/);
  assert.match(html, /src=["']\/settings\.js(?:\?[^"']*)?["'][^>]*type=["']module["']/);
  assert.equal((html.match(/id=["']settingsScreen["']/g) || []).length, 1);
  assert.equal((html.match(/id=["']openSettingsBtn["']/g) || []).length, 1);
});

test('all HTML IDs are unique', () => {
  const ids = [...html.matchAll(/\bid=["']([^"']+)["']/g)].map((match) => match[1]);
  assert.equal(ids.length, new Set(ids).size, 'duplicate HTML id found');
});

test('settings screen has one base rule and one hidden rule', () => {
  assert.equal((css.match(/^\.settings-screen\s*\{/gm) || []).length, 1);
  assert.equal((css.match(/^\.settings-screen\[hidden\]\s*\{/gm) || []).length, 1);
  assert.doesNotMatch(css, /settingsScreenIn|is-entering|is-leaving/);
});

test('JavaScript and CSS use the same animation state names', () => {
  for (const name of ['is-opening', 'is-closing', 'is-revealing']) {
    assert.ok(css.includes('.settings-screen.' + name), 'missing CSS state ' + name);
    assert.ok(motionJs.includes("'" + name + "'"), 'missing controller state ' + name);
  }
  for (const name of ['settingsScreenEnter', 'settingsScreenExit', 'settingsGroupReveal']) {
    assert.ok(css.includes('@keyframes ' + name), 'missing keyframes ' + name);
    assert.ok(motionJs.includes("'" + name + "'"), 'missing controller animation ' + name);
  }
  assert.ok(css.includes('@keyframes settingsGearTurn'));
  assert.ok(css.includes('.profile-settings-entry.is-opening .settings-entry-icon svg'));
  assert.ok(settingsJs.includes('window.MetkiMotionDiagnostics'));
});

test('legacy transition lifecycle is removed and reduced motion remains supported', () => {
  assert.doesNotMatch(settingsJs + motionJs, /transitionend|is-entering|is-leaving/);
  assert.match(settingsJs, /prefers-reduced-motion: reduce/);
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
});

test('settings control IDs referenced by settings.js exist in the document', () => {
  const ids = new Set([...html.matchAll(/\bid=["']([^"']+)["']/g)].map((match) => match[1]));
  const referenced = [...settingsJs.matchAll(/\$\(['"]([^'"]+)['"]\)/g)].map((match) => match[1]);
  const missing = [...new Set(referenced.filter((id) => !ids.has(id)))];
  assert.deepEqual(missing, [], 'settings.js references missing HTML IDs');
});

class FakeClassList {
  values = new Set();
  add(...names) { names.forEach((name) => this.values.add(name)); }
  remove(...names) { names.forEach((name) => this.values.delete(name)); }
  contains(name) { return this.values.has(name); }
}

class FakeElement {
  classList = new FakeClassList();
  hidden = false;
  offsetWidth = 100;
  listeners = new Map();
  groups = [];
  addEventListener(type, callback) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(callback);
  }
  removeEventListener(type, callback) { this.listeners.get(type)?.delete(callback); }
  querySelectorAll(selector) { return selector === '.settings-group' ? this.groups : []; }
  dispatchAnimation(target, animationName) {
    const event = { target, animationName };
    for (const callback of this.listeners.get('animationend') || []) callback(event);
  }
}

function createHarness({ reduced = false, groupCount = 3 } = {}) {
  const screen = new FakeElement();
  const trigger = new FakeElement();
  const groups = Array.from({ length: groupCount }, () => new FakeElement());
  groups.forEach((group) => group.classList.add('settings-group'));
  screen.groups = groups;
  let nextTimer = 1;
  const timers = new Map();
  const controller = createSettingsMotionController({
    screen,
    trigger,
    reducedMotion: () => reduced,
    setTimer(callback, delay) {
      const id = nextTimer++;
      timers.set(id, { callback, delay });
      return id;
    },
    clearTimer(id) { timers.delete(id); }
  });
  const runTimers = () => {
    for (const [id, timer] of [...timers]) {
      timers.delete(id);
      timer.callback();
    }
  };
  return { screen, trigger, groups, controller, timers, runTimers };
}

test('open starts screen, group and gear animations; animationend clears their states', () => {
  const h = createHarness();
  h.screen.hidden = true;
  h.controller.open();
  assert.equal(h.screen.hidden, false);
  assert.ok(h.screen.classList.contains('is-opening'));
  assert.ok(h.screen.classList.contains('is-revealing'));
  assert.ok(h.trigger.classList.contains('is-opening'));

  h.screen.dispatchAnimation(h.screen, 'settingsScreenEnter');
  assert.equal(h.screen.classList.contains('is-opening'), false);
  h.trigger.dispatchAnimation(h.trigger, 'settingsGearTurn');
  assert.equal(h.trigger.classList.contains('is-opening'), false);

  h.groups.forEach((group) => h.screen.dispatchAnimation(group, 'settingsGroupReveal'));
  assert.equal(h.screen.classList.contains('is-revealing'), false);
  assert.equal(h.timers.size, 0);
});

test('close waits for the exit animation before hiding the screen', () => {
  const h = createHarness();
  h.controller.open();
  assert.equal(h.controller.close(), true);
  assert.ok(h.screen.classList.contains('is-closing'));
  assert.equal(h.screen.hidden, false);
  h.screen.dispatchAnimation(h.screen, 'settingsScreenExit');
  assert.equal(h.screen.hidden, true);
  assert.equal(h.screen.classList.contains('is-closing'), false);
  assert.equal(h.timers.size, 0);
});

test('repeated close is ignored and reopening cancels an in-flight close', () => {
  const h = createHarness();
  h.controller.open();
  h.controller.close();
  assert.equal(h.controller.close(), false);
  assert.equal(h.timers.size, 1);

  h.controller.open();
  assert.equal(h.screen.hidden, false);
  assert.equal(h.screen.classList.contains('is-closing'), false);
  assert.ok(h.screen.classList.contains('is-opening'));
  assert.equal(h.timers.size, 1);
  h.runTimers();
  assert.equal(h.screen.hidden, false);
  assert.equal(h.screen.classList.contains('is-closing'), false);
});

test('rapid open-close-open-close sequence leaves a clean hidden state', () => {
  const h = createHarness();
  h.screen.hidden = true;
  h.controller.open();
  h.controller.close();
  h.controller.open();
  h.controller.close();
  assert.equal(h.screen.hidden, false);
  assert.ok(h.screen.classList.contains('is-closing'));
  h.screen.dispatchAnimation(h.screen, 'settingsScreenExit');
  assert.equal(h.screen.hidden, true);
  assert.equal(h.screen.classList.contains('is-opening'), false);
  assert.equal(h.screen.classList.contains('is-closing'), false);
});

test('reduced-motion preference skips animation and hides immediately', () => {
  const h = createHarness({ reduced: true });
  h.screen.hidden = true;
  h.controller.open();
  assert.equal(h.screen.hidden, false);
  assert.equal(h.screen.classList.contains('is-opening'), false);
  assert.equal(h.screen.classList.contains('is-revealing'), false);
  h.controller.close();
  assert.equal(h.screen.hidden, true);
  assert.equal(h.screen.classList.contains('is-closing'), false);
});

test('close fallback completes if the WebView does not emit animationend', () => {
  const h = createHarness();
  h.controller.open();
  h.controller.close();
  h.runTimers();
  assert.equal(h.screen.hidden, true);
});
