/** Sliding-window limiter. hit() returns how many events are inside the window. */
export class RateWindow {
  constructor(windowMs, maxKeys = 5000) {
    this.windowMs = windowMs;
    this.maxKeys = maxKeys;
    this.map = new Map();
  }

  hit(key, now = Date.now(), windowMs = this.windowMs) {
    const list = (this.map.get(key) || []).filter((t) => now - t < windowMs);
    list.push(now);
    this.map.delete(key);
    this.map.set(key, list);
    if (this.map.size > this.maxKeys) this.map.delete(this.map.keys().next().value);
    return list.length;
  }

  reset(key) {
    this.map.delete(key);
  }
}
