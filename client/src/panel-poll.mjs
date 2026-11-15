// Framework-free controller: one request at a time, including while an aborted
// transport is settling. Cached data belongs to its exact paginated URL.
export function createPanelPoll({fetcher, onChange, schedule = setTimeout, cancel = clearTimeout, interval = 10000, timeout = 12000}) {
  let mounted = false, visible = false, url = '', timer, flight, generation = 0;
  const cache = new Map();
  const active = () => mounted && visible && !!url;
  const clearTimer = () => { if (timer !== undefined) cancel(timer); timer = undefined; };
  function publish(value) { if (active()) onChange(value); }
  function remember(key, value) {
    cache.delete(key); cache.set(key, value);
    if (cache.size > 16) cache.delete(cache.keys().next().value);
  }
  async function poll() {
    clearTimer();
    if (!active() || flight) return;
    const key = url, epoch = generation, controller = new AbortController();
    const request = {controller}; flight = request;
    let timedOut = false;
    const deadline = schedule(() => {
      timedOut = true;
      if (epoch === generation && active()) {
        const next = {...cache.get(key), error: Object.assign(new Error('HTTP timeout'), {code: 'timeout'})};
        remember(key, next); publish(next);
      }
      controller.abort();
      // Keep flight ownership until the transport settles, even if abort is ignored.
    }, timeout);
    request.deadline = deadline;
    try {
      const previous = cache.get(key);
      const response = await fetcher(key, {credentials: 'same-origin', signal: controller.signal, headers: previous?.etag ? {'If-None-Match': previous.etag} : {}});
      if (epoch !== generation || !active() || timedOut || controller.signal.aborted) return;
      if (response.status === 304) {
        if (!previous) throw Object.assign(new Error('Unexpected HTTP 304'), {code: 'invalidResponse'});
        if (previous.error) { const next = {...previous, error: null}; cache.set(key, next); publish(next); }
        return;
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      if (epoch !== generation || !active() || timedOut || controller.signal.aborted) return;
      const next = {data, error: null, etag: response.headers?.get('etag') || null, sampledAt: response.headers?.get('x-supervisor-sampled-at') || null};
      remember(key, next); publish(next);
    } catch (error) {
      if (epoch === generation && active() && !controller.signal.aborted && !timedOut) {
        const next = {...cache.get(key), error};
        remember(key, next); publish(next);
      }
    } finally {
      cancel(deadline);
      if (flight === request) flight = undefined;
      if (active()) {
        if (epoch !== generation) void poll();
        else if (interval !== false) timer = schedule(poll, interval);
      }
    }
  }
  function update(next) {
    const changed = next.url !== undefined && next.url !== url;
    const wasActive = active();
    if (next.mounted !== undefined) mounted = next.mounted;
    if (next.visible !== undefined) visible = next.visible;
    if (next.url !== undefined) url = next.url;
    if (changed || wasActive !== active()) {
      generation++; clearTimer();
      if (flight) { cancel(flight.deadline); flight.controller.abort(); }
      if (active()) {
        publish(cache.get(url) || {data: null, error: null});
        void poll();
      }
    }
  }
  return {update, dispose() { update({mounted: false}); cache.clear(); }};
}
