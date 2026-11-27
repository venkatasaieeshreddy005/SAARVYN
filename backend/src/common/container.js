/**
 * A very small dependency container.
 *
 * Every service and controller is a plain class that lists what it needs in `static inject = [...]`.
 * `container.get(SomeClass)` builds the class once (a singleton), building its dependencies first.
 * Tokens that are not classes (for example the database `DB`) are registered with `container.provide(token, factory)`.
 *
 * After everything is built, `init()` calls `onModuleInit()` on each instance that has it (background loops, job
 * schedulers), and `close()` calls `onModuleDestroy()` in reverse order on shutdown.
 */
export class Container {
  constructor() {
    this.instances = new Map();
    this.factories = new Map();
    this.order = [];
    this.building = new Set();
  }

  provide(token, factory) {
    this.factories.set(token, factory);
    return this;
  }

  set(token, instance) {
    this.instances.set(token, instance);
    this.order.push(instance);
    return this;
  }

  /** Values from async factories (the database connection) must be resolved before classes need them. */
  async resolveFactories() {
    for (const [token, factory] of this.factories) {
      if (!this.instances.has(token)) this.set(token, await factory(this));
    }
  }

  get(token) {
    if (this.instances.has(token)) return this.instances.get(token);
    if (typeof token !== "function") throw new Error(`Nothing is registered for ${String(token)}`);
    if (this.building.has(token)) throw new Error(`Circular dependency while building ${token.name}`);
    this.building.add(token);
    const deps = (token.inject ?? []).map((t) => {
      if (t === undefined) throw new Error(`${token.name} has a dependency without a token`);
      return this.get(t);
    });
    const instance = new token(...deps);
    this.building.delete(token);
    this.set(token, instance);
    return instance;
  }

  async init() {
    for (const i of [...this.order]) if (typeof i?.onModuleInit === "function") await i.onModuleInit();
  }

  async close() {
    for (const i of [...this.order].reverse()) if (typeof i?.onModuleDestroy === "function") await i.onModuleDestroy();
  }
}
