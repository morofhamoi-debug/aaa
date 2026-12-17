import test from 'node:test';
import assert from 'node:assert/strict';
import { getCompassHeadingFromOrientation } from '../public/compass.js';

test('absolute portrait orientation maps counter-clockwise turns to west', () => {
  assert.equal(getCompassHeadingFromOrientation({ absolute: true, alpha: 0, beta: 90, gamma: 0 }), 0);
  assert.equal(getCompassHeadingFromOrientation({ absolute: true, alpha: 90, beta: 90, gamma: 0 }), 270);
  assert.equal(getCompassHeadingFromOrientation({ absolute: true, alpha: 180, beta: 90, gamma: 0 }), 180);
  assert.equal(getCompassHeadingFromOrientation({ absolute: true, alpha: 270, beta: 90, gamma: 0 }), 90);
});

test('iOS calibrated compass heading is used as clockwise heading', () => {
  assert.equal(getCompassHeadingFromOrientation({ absolute: false, alpha: 10, webkitCompassHeading: 275 }), 275);
});

test('relative orientation is not treated as an absolute compass', () => {
  assert.equal(getCompassHeadingFromOrientation({ absolute: false, alpha: 90, beta: 90, gamma: 0 }), null);
});

test('alpha-only absolute readings retain standard 360-alpha conversion', () => {
  assert.equal(getCompassHeadingFromOrientation({ absolute: true, alpha: 90 }), 270);
});

test('heading is normalized across the zero-degree boundary', () => {
  assert.equal(getCompassHeadingFromOrientation({ absolute: true, alpha: 360, beta: 90, gamma: 0 }), 0);
});
