(function (root, factory) {
  if (typeof module === "object" && module.exports)
    module.exports = factory(require("./incident-engine.js"));
  else root.LocalHelp = factory(root.HelpEngine);
})(globalThis, function (E) {
  "use strict";
  const KEY = "buheng-seven-channel-v5",
    sources = ["demo", "device", "manual"];
  const time = (v) => Number.isSafeInteger(v) && v >= 0;
  function meta(value) {
    if (!value || typeof value !== "object") return {};
    const m = {};
    if (["L", "R"].includes(value.foot)) m.foot = value.foot;
    if (typeof value.key === "string") m.key = value.key.slice(0, 160);
    if ([14, 15].includes(value.mask)) m.mask = value.mask;
    if (typeof value.ratio === "number" && Number.isFinite(value.ratio))
      m.ratio = value.ratio;
    if (time(value.lowMs)) m.lowMs = value.lowMs;
    return m;
  }
  function valid(r) {
    return (
      r &&
      typeof r.id === "string" &&
      r.id.length > 0 &&
      r.id.length < 100 &&
      sources.includes(r.source) &&
      time(r.createdAt) &&
      r.deadlineAt === r.createdAt + E.WINDOW_MS &&
      ["confirming", "alert", "cancelled", "resolved"].includes(r.phase) &&
      [null, "no_response", "help_requested", "elder_declined"].includes(
        r.reason,
      ) &&
      ["alertedAt", "respondedAt", "ackAt", "resolvedAt"].every(
        (k) => r[k] === null || time(r[k]),
      ) &&
      [undefined, "safe", "help"].includes(r.lateResponse)
    );
  }
  function parse(raw) {
    try {
      const a = JSON.parse(raw);
      if (!Array.isArray(a)) return [];
      const seen = new Set();
      return a
        .filter((r) => valid(r) && !seen.has(r.id) && !!seen.add(r.id))
        .map((r) => ({ ...r, meta: meta(r.meta) }))
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, 100);
    } catch {
      return [];
    }
  }
  class Store {
    constructor({
      storage,
      now = Date.now,
      id = () => Math.random().toString(36).slice(2),
      key = KEY,
    } = {}) {
      this.storage = storage;
      this.now = now;
      this.id = id;
      this.key = key;
      this.rows = [];
      this.persistent = true;
      this.load();
    }
    load() {
      try {
        this.rows = parse(this.storage.getItem(this.key));
      } catch {
        this.persistent = false;
      }
      return this.rows;
    }
    save() {
      this.rows = this.rows.slice(0, 100);
      try {
        this.storage.setItem(this.key, JSON.stringify(this.rows));
      } catch {
        this.persistent = false;
      }
      return this.rows;
    }
    tick() {
      this.load();
      const next = this.rows.map((r) => E.step(r, "tick", this.now())),
        changed = JSON.stringify(next) !== JSON.stringify(this.rows);
      this.rows = next;
      if (changed) this.save();
      return changed;
    }
    active() {
      return (
        this.rows.find((r) => ["confirming", "alert"].includes(r.phase)) || null
      );
    }
    startSource(source, metadata = {}, immediate = false) {
      this.tick();
      if (!sources.includes(source)) throw Error("Invalid incident source");
      if (this.active()) return { blocked: true, row: this.active() };
      const at = this.now();
      let row = E.create({ id: this.id(), at, source });
      row.meta = meta(metadata);
      if (immediate) row = E.step(row, "help", at);
      this.rows.unshift(row);
      this.save();
      return { row };
    }
    start(immediate = false) {
      return this.startSource("demo", {}, immediate);
    }
    act(id, action) {
      this.load();
      const r = this.rows.find((r) => r.id === id);
      if (!r) return null;
      const next = E.step(r, action, this.now());
      this.rows = this.rows.map((r) => (r.id === id ? next : r));
      this.save();
      return next;
    }
  }
  return { Store, parse, valid, KEY };
});
