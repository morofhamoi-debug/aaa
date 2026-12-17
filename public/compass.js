export function normalizeCompassHeading(value) {
  if (!Number.isFinite(value)) return null;
  return ((value % 360) + 360) % 360;
}

/** Convert absolute DeviceOrientation angles (degrees) to the heading of the device's top edge. */
export function getCompassHeadingFromOrientation(event) {
  if (!event || typeof event !== 'object') return null;
  if (Number.isFinite(event.webkitCompassHeading)) {
    return normalizeCompassHeading(event.webkitCompassHeading);
  }
  if (event.absolute !== true || !Number.isFinite(event.alpha)) return null;

  const alpha = event.alpha;
  if (!Number.isFinite(event.beta) && !Number.isFinite(event.gamma)) {
    return normalizeCompassHeading(360 - alpha);
  }

  const toRadians = Math.PI / 180;
  const x = (Number.isFinite(event.beta) ? event.beta : 0) * toRadians;
  const y = (Number.isFinite(event.gamma) ? event.gamma : 0) * toRadians;
  const z = alpha * toRadians;
  const cX = Math.cos(x), cY = Math.cos(y), cZ = Math.cos(z);
  const sX = Math.sin(x), sY = Math.sin(y), sZ = Math.sin(z);
  const vectorX = -cZ * sY - sZ * sX * cY;
  const vectorY = -sZ * sY + cZ * sX * cY;

  if (Math.hypot(vectorX, vectorY) < 1e-8) return normalizeCompassHeading(360 - alpha);
  return normalizeCompassHeading(Math.atan2(vectorX, vectorY) / toRadians);
}
