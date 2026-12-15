// Durable Object: one instance per throttle key. Counts are exact and shared by every Worker isolate and location.
// Each request to one instance is processed one at a time, so check-and-increment cannot race.
import limiterLib from '../../limiter.js';

const { LOGIN_WINDOW, LOGIN_MAX_FAILS } = limiterLib;
const STATE = 'state';
const json = (status, data) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

export class RateLimiter {
  constructor(state) {
    this.storage = state.storage;
  }

  async fetch(request) {
    let body;
    try { body = await request.json(); } catch { return json(400, { error: 'bad op' }); }
    const now = Date.now();
    const s = (await this.storage.get(STATE)) || { hits: [], fails: 0, first: 0 };

    switch (body.op) {
      case 'hit': {
        // Sliding window: limited when `max` hits already fall inside the last `windowMs`.
        const max = Number(body.max), windowMs = Number(body.windowMs);
        s.hits = (s.hits || []).filter(t => now - t < windowMs);
        const limited = s.hits.length >= max;
        if (!limited) s.hits.push(now);
        await this.storage.put(STATE, s);
        return json(200, { limited });
      }
      case 'isLimited': {
        const limited = !!s.first && now - s.first < LOGIN_WINDOW && s.fails >= LOGIN_MAX_FAILS;
        return json(200, { limited });
      }
      case 'recordFail': {
        if (!s.first || now - s.first >= LOGIN_WINDOW) { s.first = now; s.fails = 1; }
        else s.fails++;
        await this.storage.put(STATE, s);
        return json(200, { ok: true });
      }
      case 'clear': {
        await this.storage.deleteAll();
        return json(200, { ok: true });
      }
      default:
        return json(400, { error: 'unknown op' });
    }
  }
}
