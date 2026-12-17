import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL('../' + path, import.meta.url), 'utf8');
const [css, app, html, settings] = await Promise.all([
  read('public/styles.css'),
  read('public/app.js'),
  read('public/index.html'),
  read('public/settings.js')
]);

test('shared motion tokens and composited transitions are present', () => {
  for (const token of ['--motion-fast', '--motion-control', '--motion-panel', '--motion-screen', '--motion-ease']) {
    assert.ok(css.includes(token), 'missing motion token ' + token);
  }
  assert.match(css, /@keyframes metkiViewEnter/);
  assert.match(css, /\.view\.active:not\(#mapView\)/);
  assert.doesNotMatch(css, /\.view\.active\s*\{\s*animation:\s*metkiViewEnter/);
  assert.match(css, /@keyframes metkiPanelEnter/);
  assert.match(css, /@keyframes metkiMessageEnter/);
  assert.match(css, /@keyframes metkiDialogExit/);
  assert.match(settings, /function closeAnimatedDialog\(dialog\)/);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
});

test('route panel no longer has the old unconditional animation cancellation', () => {
  assert.doesNotMatch(css, /\.route-panel\s*\{[^}]*animation:\s*none\s*;/);
});

test('chat polling keeps existing message elements and preserves scroll position', () => {
  assert.match(app, /function createChatMessageElement\(item\)/);
  assert.match(app, /data-message-id/);
  assert.doesNotMatch(app.slice(app.indexOf('function renderChatMessages'), app.indexOf('function formatChatTime')), /container\.replaceChildren\(\)/);
  assert.match(app, /if \(!preserveScroll \|\| nearBottom\) container\.scrollTop = container\.scrollHeight/);
});

test('sheet visibility has a reduced-motion-safe close fallback', () => {
  assert.match(app, /function setAnimatedVisibility\(id, visible\)/);
  assert.match(app, /setAnimatedVisibility\('routePanel', false\)/);
  assert.match(app, /setAnimatedVisibility\('routeSearchResults', false\)/);
  assert.match(app, /panelMotionTimers/);
  assert.match(app, /element\.classList\.contains\('is-closing'\)/);
  assert.match(html, /styles\.css\?v=20261217-map-performance-1/);
});
