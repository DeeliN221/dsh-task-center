// Framework-free controller: one request at a time, including while an aborted
// transport is settling. Cached data belongs to its exact paginated URL.
/** One cached poll state, as rendered by the panel. */
export interface PollState<T> {
  data?: T | null;
  error?: (Error & {code?: string}) | null;
  etag?: string | null;
  sampledAt?: string | null;
}

/** The controller's inputs: a transport, a publish callback and timers. */
export interface PanelPollOptions<T> {
  fetcher(url: string, init: RequestInit): Promise<Response>;
  onChange(state: PollState<T>): void;
  schedule?(callback: () => void, ms: number): unknown;
  cancel?(handle: unknown): void;
  interval?: number | false;
  timeout?: number;
}

/** The panel's polling inputs: whether the panel is mounted, visible and where it points. */
export interface PanelPollUpdate {
  mounted?: boolean;
  visible?: boolean;
  url?: string;
}

/** The controller handle the panel keeps. */
export interface PanelPoll<T> {
  update(next: PanelPollUpdate): void;
  dispose(): void;
}

/** One in-flight request; the deadline handle rides along for cancellation. */
interface PollFlight {
  controller: AbortController;
  deadline?: unknown;
}

export function createPanelPoll<T>({fetcher, onChange, schedule = setTimeout, cancel = clearTimeout, interval = 10000, timeout = 12000}: PanelPollOptions<T>): PanelPoll<T> {
  let mounted = false, visible = false, url = '', timer: unknown, flight: PollFlight | undefined, generation = 0;
  const cache = new Map<string, PollState<T>>();
  const active = (): boolean => mounted && visible && !!url;
  const clearTimer = (): void => { if (timer !== undefined) cancel(timer); timer = undefined; };
  function publish(value: PollState<T>): void { if (active()) onChange(value); }
  function remember(key: string, value: PollState<T>): void {
    cache.delete(key); cache.set(key, value);
    if (cache.size > 16) {
      // Map iteration is insertion-ordered, so the first key is the stalest.
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
  }
  async function poll(): Promise<void> {
    clearTimer();
    if (!active() || flight) return;
    const key = url, epoch = generation, controller = new AbortController();
    const request: PollFlight = {controller}; flight = request;
    let timedOut = false;
    const deadline = schedule(() => {
      timedOut = true;
      if (epoch === generation && active()) {
        const next: PollState<T> = {...cache.get(key), error: Object.assign(new Error('HTTP timeout'), {code: 'timeout'})};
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
        if (previous.error) { const next: PollState<T> = {...previous, error: null}; cache.set(key, next); publish(next); }
        return;
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json() as T;
      if (epoch !== generation || !active() || timedOut || controller.signal.aborted) return;
      const next: PollState<T> = {data, error: null, etag: response.headers?.get('etag') || null, sampledAt: response.headers?.get('x-supervisor-sampled-at') || null};
      remember(key, next); publish(next);
    } catch (error) {
      if (epoch === generation && active() && !controller.signal.aborted && !timedOut) {
        const next: PollState<T> = {...cache.get(key), error: error as Error & {code?: string}};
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
  function update(next: PanelPollUpdate): void {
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
