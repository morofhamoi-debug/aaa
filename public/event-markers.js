export function normalizeEventMarkers(events) {
  if (!Array.isArray(events)) return [];

  const normalizedById = new Map();
  for (const event of events) {
    if (!event || typeof event !== 'object') continue;
    if (event.id === null || event.id === undefined || String(event.id).trim() === '') continue;

    const rawLatitude = event.latitude;
    const rawLongitude = event.longitude;
    if (rawLatitude === null || rawLatitude === undefined || String(rawLatitude).trim() === ''
      || rawLongitude === null || rawLongitude === undefined || String(rawLongitude).trim() === '') continue;

    const latitude = Number(rawLatitude);
    const longitude = Number(rawLongitude);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)
      || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) continue;

    const id = String(event.id).trim();
    normalizedById.set(id, { ...event, id, latitude, longitude });
  }

  return [...normalizedById.values()];
}

export function presentEventMarkers(events, viewerTelegramId = null) {
  return normalizeEventMarkers(events).map((event) => {
    const { author_telegram_id: authorTelegramId, ...visibleEvent } = event;
    return {
      ...visibleEvent,
      is_mine: viewerTelegramId !== null
        && viewerTelegramId !== undefined
        && String(authorTelegramId) === String(viewerTelegramId)
    };
  });
}

export function createEventMarkerFeatureCollection(events) {
  const normalized = normalizeEventMarkers(events);
  return {
    type: 'FeatureCollection',
    features: normalized.map((event) => ({
      type: 'Feature',
      id: event.id,
      properties: { eventId: event.id },
      geometry: {
        type: 'Point',
        // GeoJSON and MapLibre require [longitude, latitude].
        coordinates: [event.longitude, event.latitude]
      }
    }))
  };
}

export function getEventMarkerBounds(events) {
  const normalized = normalizeEventMarkers(events);
  if (!normalized.length) return null;

  let minLongitude = Infinity;
  let minLatitude = Infinity;
  let maxLongitude = -Infinity;
  let maxLatitude = -Infinity;

  for (const event of normalized) {
    minLongitude = Math.min(minLongitude, event.longitude);
    minLatitude = Math.min(minLatitude, event.latitude);
    maxLongitude = Math.max(maxLongitude, event.longitude);
    maxLatitude = Math.max(maxLatitude, event.latitude);
  }

  return [[minLongitude, minLatitude], [maxLongitude, maxLatitude]];
}

export function getInitialMapViewport(events, location, userInteracted = false) {
  if (userInteracted) return null;

  const normalized = normalizeEventMarkers(events);
  if (normalized.length === 1) {
    return {
      kind: 'markers',
      center: [normalized[0].longitude, normalized[0].latitude],
      zoom: 14.5
    };
  }
  if (normalized.length > 1) {
    return {
      kind: 'markers',
      bounds: getEventMarkerBounds(normalized),
      maxZoom: 14.5
    };
  }

  const latitude = Number(location?.lat ?? location?.latitude);
  const longitude = Number(location?.lng ?? location?.longitude);
  if (Number.isFinite(latitude) && latitude >= -90 && latitude <= 90
    && Number.isFinite(longitude) && longitude >= -180 && longitude <= 180) {
    return { kind: 'location', center: [longitude, latitude], zoom: 14.5 };
  }

  return null;
}
