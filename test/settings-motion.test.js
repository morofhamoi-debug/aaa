import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL('../' + path, import.meta.url), 'utf8');
const [html, css, settingsJs] = await Promise.all([
  read('public/index.html'),
  read('public/styles.css'),
  read('public/settings.js')
]);

test('the live HTML loads one canonical settings stylesheet and module', () => {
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
    assert.ok(settingsJs.includes("'" + name + "'"), 'missing JS state ' + name);
  }
  for (const name of ['settingsScreenEnter', 'settingsScreenExit', 'settingsGroupReveal']) {
    assert.ok(css.includes('@keyframes ' + name), 'missing keyframes ' + name);
    assert.ok(settingsJs.includes("'" + name + "'"), 'missing JS animation handler ' + name);
  }
  assert.ok(css.includes('@keyframes settingsGearTurn'));
  assert.ok(css.includes('.profile-settings-entry.is-opening .settings-entry-icon svg'));
  assert.ok(settingsJs.includes('window.MetkiMotionDiagnostics'));
});

test('legacy transition lifecycle is removed and reduced motion remains supported', () => {
  assert.doesNotMatch(settingsJs, /transitionend|is-entering|is-leaving/);
  assert.match(settingsJs, /prefers-reduced-motion: reduce/);
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
});

test('settings control IDs referenced by settings.js exist in the document', () => {
  const ids = new Set([...html.matchAll(/\bid=["']([^"']+)["']/g)].map((match) => match[1]));
  const referenced = [...settingsJs.matchAll(/\$\(['"]([^'"]+)['"]\)/g)].map((match) => match[1]);
  const missing = [...new Set(referenced.filter((id) => !ids.has(id)))];
  assert.deepEqual(missing, [], 'settings.js references missing HTML IDs');
});
