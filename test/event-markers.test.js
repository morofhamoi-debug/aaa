import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createEventMarkerFeatureCollection,
  getEventMarkerBounds,
  normalizeEventMarkers,
  presentEventMarkers
} from '../public/event-markers.js';

test('normalizes numeric coordinate strings and keeps longitude before latitude', () => {
  const events = normalizeEventMarkers([
    { id: 'one', latitude: '45.1192', longitude: '38.9420', description: 'test' }
  ]);

  assert.equal(events.length, 1);
  assert.equal(events[0].latitude, 45.1192);
  assert.equal(events[0].longitude, 38.942);
  assert.equal(events[0].description, 'test');

  const collection = createEventMarkerFeatureCollection(events);
  assert.deepEqual(collection.features[0].geometry.coordinates, [38.942, 45.1192]);
});

test('rejects rows with missing IDs, blank coordinates, NaN and out-of-range values', () => {
  const events = normalizeEventMarkers([
    { latitude: 10, longitude: 10 },
    { id: 'blank', latitude: '', longitude: 10 },
    { id: 'nan', latitude: 'north', longitude: 10 },
    { id: 'lat-range', latitude: 91, longitude: 10 },
    { id: 'lng-range', latitude: 10, longitude: 181 },
    { id: 'null', latitude: null, longitude: 10 }
  ]);

  assert.deepEqual(events, []);
  assert.deepEqual(createEventMarkerFeatureCollection(events), {
    type: 'FeatureCollection',
    features: []
  });
});

test('deduplicates by ID and keeps the newest occurrence in the supplied result', () => {
  const events = normalizeEventMarkers([
    { id: 'same', latitude: 10, longitude: 20, description: 'older' },
    { id: 'same', latitude: 11, longitude: 21, description: 'newer' }
  ]);

  assert.equal(events.length, 1);
  assert.equal(events[0].description, 'newer');
  assert.deepEqual([events[0].longitude, events[0].latitude], [21, 11]);
});

test('returns valid bounds for all marker coordinates and null for an empty list', () => {
  assert.deepEqual(getEventMarkerBounds([
    { id: 'a', latitude: 10, longitude: 20 },
    { id: 'b', latitude: -5, longitude: 35 }
  ]), [[20, -5], [35, 10]]);
  assert.equal(getEventMarkerBounds([]), null);
});

test('handles non-array responses without throwing', () => {
  assert.deepEqual(normalizeEventMarkers(null), []);
  assert.deepEqual(createEventMarkerFeatureCollection(undefined), {
    type: 'FeatureCollection',
    features: []
  });
});

test('initial viewport prioritizes active markers over a remembered user location', async () => {
  const { getInitialMapViewport } = await import('../public/event-markers.js');
  const viewport = getInitialMapViewport([
    { id: 'a', latitude: 45.1143, longitude: 38.9404 },
    { id: 'b', latitude: 45.1193, longitude: 38.9420 }
  ], { lat: 56.0, lng: 37.0 });

  assert.equal(viewport.kind, 'markers');
  assert.deepEqual(viewport.bounds, [[38.9404, 45.1143], [38.942, 45.1193]]);
  assert.equal(viewport.maxZoom, 14.5);
});

test('initial viewport uses device location only when there are no active markers', async () => {
  const { getInitialMapViewport } = await import('../public/event-markers.js');
  assert.deepEqual(getInitialMapViewport([], { latitude: 56, longitude: 37 }), {
    kind: 'location',
    center: [37, 56],
    zoom: 14.5
  });
});

test('initial viewport never overrides a deliberate manual map movement', async () => {
  const { getInitialMapViewport } = await import('../public/event-markers.js');
  assert.equal(getInitialMapViewport([
    { id: 'a', latitude: 45, longitude: 38 }
  ], { lat: 56, lng: 37 }, true), null);
});

test('initial viewport handles a single marker with a close zoom', async () => {
  const { getInitialMapViewport } = await import('../public/event-markers.js');
  assert.deepEqual(getInitialMapViewport([
    { id: 'a', latitude: 45, longitude: 38 }
  ], null), {
    kind: 'markers',
    center: [38, 45],
    zoom: 14.5
  });
});


test('event responses expose per-viewer ownership without disclosing Telegram IDs', () => {
  const rows = [
    { id: 'mine', author_telegram_id: 12345, latitude: 45, longitude: 38, description: 'my marker' },
    { id: 'other', author_telegram_id: 67890, latitude: 46, longitude: 39, description: 'other marker' }
  ];

  const visible = presentEventMarkers(rows, '12345');
  assert.equal(visible.length, 2);
  assert.deepEqual(visible.map((event) => event.is_mine), [true, false]);
  assert.ok(visible.every((event) => !Object.hasOwn(event, 'author_telegram_id')));
  assert.equal(visible[0].description, 'my marker');

  const anonymous = presentEventMarkers(rows);
  assert.deepEqual(anonymous.map((event) => event.is_mine), [false, false]);
  assert.ok(anonymous.every((event) => !Object.hasOwn(event, 'author_telegram_id')));
});
