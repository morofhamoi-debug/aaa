import test from 'node:test';
import assert from 'node:assert/strict';
import { attachAdaptiveMapPerformance } from '../public/map-performance.js';

class FakeMap {
  constructor() {
    this.listeners = new Map();
    this.pixelRatio = 3;
    this.pixelRatioChanges = [];
  }
  on(name, callback) {
    if (!this.listeners.has(name)) this.listeners.set(name, new Set());
    this.listeners.get(name).add(callback);
  }
  off(name, callback) {
    this.listeners.get(name)?.delete(callback);
  }
  emit(name) {
    for (const callback of this.listeners.get(name) || []) callback({});
  }
  getPixelRatio() { return this.pixelRatio; }
  setPixelRatio(value) {
    this.pixelRatio = value;
    this.pixelRatioChanges.push(value);
  }
}

function createFrameHarness(refreshInterval = 1000 / 120) {
  let now = 0;
  const queue = [];
  const windowRef = {
    devicePixelRatio: 3,
    requestAnimationFrame(callback) {
      queue.push(callback);
      return queue.length;
    }
  };
  const documentRef = {
    visibilityState: 'visible',
    addEventListener() {},
    removeEventListener() {}
  };
  const performanceRef = { now: () => now };

  function flushRefreshProbe() {
    let timestamp = 0;
    let frames = 0;
    while (queue.length && frames < 40) {
      const callback = queue.shift();
      timestamp += refreshInterval;
      callback(timestamp);
      frames += 1;
    }
    assert.ok(frames >= 20, 'idle refresh probe should collect enough animation frames');
    assert.equal(queue.length, 0, 'refresh probe should stop after its bounded sample');
  }

  function renderAt(timestamp) {
    now = timestamp;
  }

  return { windowRef, documentRef, performanceRef, flushRefreshProbe, renderAt, pendingFrames: () => queue.length };
}

test('adaptive map quality lowers pixel ratio only after sustained missed frames', () => {
  const map = new FakeMap();
  const harness = createFrameHarness(1000 / 120);
  attachAdaptiveMapPerformance(map, harness);
  map.emit('idle');
  harness.flushRefreshProbe();

  map.emit('movestart');
  for (let i = 0; i < 14; i += 1) {
    harness.renderAt(i * (1000 / 60));
    map.emit('render');
  }
  map.emit('moveend');

  assert.ok(map.pixelRatio < 3, 'sustained 60 Hz rendering on a 120 Hz cadence should lower GPU pixel load');
  assert.equal(map.pixelRatioChanges.length, 1);
});

test('adaptive map quality does not lower resolution when render cadence matches display cadence', () => {
  const map = new FakeMap();
  const harness = createFrameHarness(1000 / 60);
  attachAdaptiveMapPerformance(map, harness);
  map.emit('idle');
  harness.flushRefreshProbe();

  map.emit('movestart');
  for (let i = 0; i < 14; i += 1) {
    harness.renderAt(i * (1000 / 60));
    map.emit('render');
  }
  map.emit('moveend');

  assert.equal(map.pixelRatio, 3);
  assert.equal(map.pixelRatioChanges.length, 0);
});

test('adaptive map quality removes listeners when disposed', () => {
  const map = new FakeMap();
  const harness = createFrameHarness();
  const dispose = attachAdaptiveMapPerformance(map, harness);
  dispose();

  assert.equal(map.listeners.get('movestart').size, 0);
  assert.equal(map.listeners.get('render').size, 0);
  assert.equal(map.listeners.get('moveend').size, 0);
  assert.equal(map.listeners.get('idle').size, 0);
});

import { readFile } from 'node:fs/promises';

test('map markers use one GeoJSON symbol layer instead of one DOM marker per event', async () => {
  const app = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(app, /const EVENT_MARKER_SOURCE_ID = 'metki-events'/);
  assert.match(app, /const EVENT_MARKER_LAYER_ID = 'metki-events-symbols'/);
  assert.match(app, /type: 'geojson'/);
  assert.match(app, /type: 'symbol'/);
  assert.match(app, /function addMapMarker\(event\)[\s\S]*?state\.markers\.set\(String\(event\.id\), event\)/);
  assert.doesNotMatch(app.slice(app.indexOf('function addMapMarker'), app.indexOf('function removeMapMarker')), /new maplibregl\.Marker/);
});

test('map performance uses the browser frame scheduler and MapLibre pixel-ratio adaptation', async () => {
  const performanceModule = await readFile(new URL('../public/map-performance.js', import.meta.url), 'utf8');
  assert.match(performanceModule, /requestAnimationFrame/);
  assert.match(performanceModule, /map\.on\('render'/);
  assert.match(performanceModule, /map\.setPixelRatio/);
  assert.doesNotMatch(performanceModule, /setInterval/);
});

test('refresh cadence is sampled only after MapLibre reaches idle', () => {
  const map = new FakeMap();
  const harness = createFrameHarness(1000 / 120);
  attachAdaptiveMapPerformance(map, harness);
  assert.equal(harness.pendingFrames(), 0, 'idle-only probe must not run during startup');
  map.emit('idle');
  harness.flushRefreshProbe();
});

test('mobile map starts at a bounded pixel ratio instead of full high-DPI density', async () => {
  const app = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(app, /pixelRatio: Math\.min\(Math\.max\(1, Number\(window\.devicePixelRatio\) \|\| 1\), 2\)/);
});
