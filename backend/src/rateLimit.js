// In-memory sliding-window limiter with a bounded key set (SR-16, SR-17).
// Per instance only (accepted risk R-1); the global cap lives in the database (SR-18).
// Keys are IPv4 addresses, IPv6 /64 prefixes or "unknown"; they stay in memory only.

export class SlidingWindowLimiter {
  /**
   * @param {object} opts
   * @param {number} opts.limit     max events allowed inside the window
   * @param {number} opts.windowMs  window length
   * @param {number} [opts.maxKeys] LRU bound on tracked keys (default 10 000)
   * @param {() => number} [opts.now]
   */
  constructor({ limit, windowMs, maxKeys = 10_000, now = Date.now }) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.maxKeys = maxKeys;
    this.now = now;
    /** @type {Map<string, number[]>} insertion order = LRU order */
    this.buckets = new Map();
  }

  #events(key, t) {
    const list = this.buckets.get(key);
    if (!list) return [];
    const cutoff = t - this.windowMs;
    let i = 0;
    while (i < list.length && list[i] <= cutoff) i += 1;
    if (i > 0) list.splice(0, i);
    return list;
  }

  #touch(key, list) {
    this.buckets.delete(key);
    if (list.length === 0) return;
    this.buckets.set(key, list);
    while (this.buckets.size > this.maxKeys) {
      const oldest = this.buckets.keys().next().value;
      this.buckets.delete(oldest);
    }
  }

  /**
   * Seconds until one more event would be allowed (>= 1): the window must drop to
   * limit-1 events, so the event at index (length - limit) has to expire.
   */
  #retryAfter(list, t) {
    const idx = list.length - this.limit;
    const expiresAt = list[Math.max(idx, 0)] + this.windowMs;
    return Math.max(1, Math.ceil((expiresAt - t) / 1000));
  }

  /** Record one event and report whether the key is now over the limit. */
  hit(key) {
    const t = this.now();
    const list = this.#events(key, t);
    list.push(t);
    // Never keep more than limit+1 timestamps per key: bounded memory per key.
    if (list.length > this.limit + 1) list.splice(0, list.length - (this.limit + 1));
    this.#touch(key, list);
    if (list.length > this.limit) {
      return { limited: true, retryAfter: this.#retryAfter(list, t) };
    }
    return { limited: false, retryAfter: 0 };
  }

  /**
   * Atomically check and record one event (single synchronous step, so concurrent requests
   * cannot all pass a check before any of them records; review R-3). If the key is already
   * at the limit nothing is recorded and `limited` is true. Otherwise the slot is taken and
   * `release()` gives it back (idempotent; a no-op once the event has left the window or
   * the key was evicted).
   * @returns {{ limited: boolean, retryAfter: number, release: () => void }}
   */
  reserve(key) {
    const t = this.now();
    const list = this.#events(key, t);
    if (list.length >= this.limit) {
      return { limited: true, retryAfter: this.#retryAfter(list, t), release: () => {} };
    }
    list.push(t);
    this.#touch(key, list);
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      const current = this.buckets.get(key);
      if (!current) return;
      const i = current.lastIndexOf(t);
      if (i === -1) return;
      current.splice(i, 1);
      if (current.length === 0) this.buckets.delete(key);
    };
    return { limited: false, retryAfter: 0, release };
  }

  get size() {
    return this.buckets.size;
  }
}
