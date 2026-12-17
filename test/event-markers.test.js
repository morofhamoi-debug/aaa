import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createEventMarkerFeatureCollection,
  getEventMarkerBounds,
  normalizeEventMarkers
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
