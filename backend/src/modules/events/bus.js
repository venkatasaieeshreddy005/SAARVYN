/** In process event bus fed by the outbox relay. Consumers must be idempotent by event id. */
export class EventBus {
  constructor() {
    this.handlers = [];
  }
  on(pattern, name, fn) {
    const re = new RegExp("^" + pattern.replace(/\./g, "\\.").replace(/\*/g, ".*") + "$");
    this.handlers.push({ pattern: re, name, fn });
  }
  async publish(e) {
    const failures = [];
    for (const h of this.handlers) {
      if (!h.pattern.test(e.type)) continue;
      try {
        await h.fn(e);
      } catch (err) {
        failures.push(`${h.name}: ${err.message}`);
      }
    }
    return failures;
  }
}
