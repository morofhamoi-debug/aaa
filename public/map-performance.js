/*
 * Adaptive MapLibre render-quality controller.
 *
 * The browser and operating system own the actual display refresh rate.
 * This module measures requestAnimationFrame cadence only while the map is
 * idle, then compares it with MapLibre's real render cadence during gestures.
 * It never creates a competing animation loop or claims to unlock a refresh
 * rate that the WebView does not expose.
 */
export function attachAdaptiveMapPerformance(
  map,
  {
    windowRef = globalThis.window,
    documentRef = globalThis.document,
    performanceRef = globalThis.performance
  } = {}
) {
  if (!map || typeof map.on !== 'function' || typeof map.setPixelRatio !== 'function'
    || typeof windowRef?.requestAnimationFrame !== 'function') {
    return () => {};
  }

  const nativePixelRatio = Math.max(1, Number(windowRef.devicePixelRatio) || 1);
  const minimumPixelRatio = Math.min(1.25, nativePixelRatio);
  let currentPixelRatio = Number(map.getPixelRatio?.()) || nativePixelRatio;
  let targetFrameMs = 1000 / 60;
  let refreshSampling = false;
  let moving = false;
  let lastRenderAt = 0;
  let renderIntervals = [];
  let stableGestures = 0;
  let disposed = false;

  const median = (values) => {
    if (!values.length) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2
      ? sorted[middle]
      : (sorted[middle - 1] + sorted[middle]) / 2;
  };

  function sampleRefreshCadence() {
    if (disposed || refreshSampling || moving || documentRef?.visibilityState === 'hidden') return;
    refreshSampling = true;
    const intervals = [];
    let previousTimestamp = 0;
    let frames = 0;

    const tick = (timestamp) => {
      if (disposed) return;
      if (moving || documentRef?.visibilityState === 'hidden') {
        refreshSampling = false;
        return;
      }
      if (previousTimestamp) {
        const interval = timestamp - previousTimestamp;
        if (interval >= 4 && interval <= 40) intervals.push(interval);
      }
      previousTimestamp = timestamp;
      frames += 1;

      if (frames < 30) {
        windowRef.requestAnimationFrame(tick);
        return;
      }

      // Ignore warm-up frames; median resists occasional timer jitter.
      const measured = median(intervals.slice(4));
      if (measured && Number.isFinite(measured)) targetFrameMs = measured;
      refreshSampling = false;
    };

    windowRef.requestAnimationFrame(tick);
  }

  function onMoveStart() {
    moving = true;
    lastRenderAt = 0;
    renderIntervals = [];
  }

  function onRender() {
    if (!moving || documentRef?.visibilityState === 'hidden') return;
    const now = performanceRef?.now?.() ?? Date.now();
    if (lastRenderAt) {
      const interval = now - lastRenderAt;
      if (interval > 0 && interval < 100) {
        renderIntervals.push(interval);
        if (renderIntervals.length > 120) renderIntervals.shift();
      }
    }
    lastRenderAt = now;
  }

  function onMoveEnd() {
    moving = false;
    lastRenderAt = 0;
    if (renderIntervals.length >= 8) {
      const sorted = [...renderIntervals].sort((a, b) => a - b);
      const p90 = sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.9) - 1)];
      const slowFrameThreshold = targetFrameMs * 1.35;
      const smoothFrameThreshold = targetFrameMs * 1.12;

      if (p90 > slowFrameThreshold && currentPixelRatio > minimumPixelRatio) {
        const nextRatio = Math.max(minimumPixelRatio, Math.round((currentPixelRatio - 0.25) * 100) / 100);
        if (nextRatio < currentPixelRatio) {
          currentPixelRatio = nextRatio;
          map.setPixelRatio(currentPixelRatio);
        }
        stableGestures = 0;
      } else if (p90 <= smoothFrameThreshold && currentPixelRatio < nativePixelRatio) {
        stableGestures += 1;
        if (stableGestures >= 3) {
          currentPixelRatio = Math.min(nativePixelRatio, Math.round((currentPixelRatio + 0.25) * 100) / 100);
          map.setPixelRatio(currentPixelRatio);
          stableGestures = 0;
        }
      } else {
        stableGestures = 0;
      }
    }
    renderIntervals = [];
  }

  function onVisibilityChange() {
    if (documentRef?.visibilityState === 'hidden') {
      moving = false;
      renderIntervals = [];
      lastRenderAt = 0;
    } else if (map.loaded?.() && !map.isMoving?.()) {
      sampleRefreshCadence();
    } else {
      map.once?.('idle', sampleRefreshCadence);
    }
  }

  map.on('movestart', onMoveStart);
  map.on('render', onRender);
  map.on('moveend', onMoveEnd);
  // Do not mistake a busy startup/loading period for the screen's refresh rate.
  map.on('idle', sampleRefreshCadence);
  documentRef?.addEventListener?.('visibilitychange', onVisibilityChange);

  return () => {
    disposed = true;
    map.off?.('movestart', onMoveStart);
    map.off?.('render', onRender);
    map.off?.('moveend', onMoveEnd);
    map.off?.('idle', sampleRefreshCadence);
    documentRef?.removeEventListener?.('visibilitychange', onVisibilityChange);
  };
}
