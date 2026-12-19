import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL('../' + path, import.meta.url), 'utf8');
const [html, css, app, settings, server] = await Promise.all([
  read('public/index.html'),
  read('public/styles.css'),
  read('public/app.js'),
  read('public/settings.js'),
  read('server/index.js')
]);

test('map action includes both hamburger and plus icon states', () => {
  assert.match(html, /class="map-action-menu"/);
  assert.match(html, /class="map-action-plus"/);
  assert.match(html, /class="map-action-label">Добавить метку/);
  assert.match(css, /\.map-action\.is-collapsed \.map-action-menu/);
  assert.match(css, /\.map-action\.is-expanded \.map-action-plus/);
});

test('map action has deterministic touch positioning and white icon states', () => {
  assert.match(css, /\.map-action\s*\{[^}]*left:50%!?important/s);
  assert.match(css, /\.map-action\.is-collapsed\s*\{[^}]*left:16\.6667%!?important/s);
  assert.match(css, /\.map-action \.map-action-menu svg,[\s\S]*?stroke:#fff!important/);
  assert.match(css, /\.placement-confirm svg\{stroke:#fff!important/);
  assert.match(app, /if \(button\.disabled \|\| state\.placing\) return/);
});

test('navigation is the default and legacy implicit auto settings migrate safely', () => {
  assert.match(settings, /mapType: 'navigation'/);
  assert.match(app, /settings\.mapType \|\| 'navigation'/);
  assert.match(settings, /value\.mapType === 'auto' && value\.mapTypeExplicit !== true/);
  assert.match(settings, /if \(key === 'mapType'\) settings\.mapTypeExplicit = true/);
  assert.match(settings, /remoteSettings\.mapType === 'auto' && remoteSettings\.mapTypeExplicit !== true/);
  assert.match(server, /'mapTypeExplicit'/);
});


test('marker ownership is resolved by the server without exposing Telegram IDs to the app', () => {
  assert.ok(server.includes("url.pathname === '/api/events/list'"));
  assert.ok(server.includes("presentEventMarkers(rows, viewerTelegramId)"));
  assert.ok(server.includes("presentEventMarkers([createdEvent], user.id)"));
  assert.ok(app.includes("event.is_mine === true"));
  assert.ok(!app.includes("event.author_telegram_id"));
});


test('event report endpoint returns forbidden for the author before the empty-count check', () => {
  const authorCheck = server.indexOf("if (result.is_author)");
  const emptyCountCheck = server.indexOf("if (!result.report_count)");
  assert.ok(authorCheck >= 0);
  assert.ok(emptyCountCheck > authorCheck);
});
