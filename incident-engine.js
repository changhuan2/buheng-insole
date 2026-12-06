(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.HelpEngine = factory();
})(globalThis, function () {
  "use strict";
  const WINDOW_MS = 10000;
  function create({ id, at, source = "test" }) {
    if (
      !id ||
      !Number.isSafeInteger(at) ||
      !["test", "device", "manual"].includes(source)
    )
      throw Error("Invalid incident");
    return {
      id,
      source,
      createdAt: at,
      deadlineAt: at + WINDOW_MS,
      phase: "confirming",
      reason: null,
      alertedAt: null,
      respondedAt: null,
      ackAt: null,
      resolvedAt: null,
    };
  }
  function step(row, action, now) {
    const next = { ...row };
    // Deadline wins at exactly 10 seconds. Late reassurance cannot retract an alert.
    if (next.phase === "confirming" && now >= next.deadlineAt) {
      next.phase = "alert";
      next.reason = "no_response";
      next.alertedAt = next.deadlineAt;
    }
    if (action === "help" && next.phase === "confirming") {
      next.phase = "alert";
      next.reason = "help_requested";
      next.alertedAt = now;
      next.respondedAt = now;
    }
    if (action === "safe" && next.phase === "confirming") {
      next.phase = "cancelled";
      next.reason = "elder_declined";
      next.respondedAt = now;
    } else if (
      ["help", "safe"].includes(action) &&
      next.phase === "alert" &&
      !next.respondedAt
    ) {
      next.respondedAt = now;
      next.lateResponse = action;
    }
    if (action === "ack" && next.phase === "alert" && !next.ackAt)
      next.ackAt = now;
    if (action === "resolve" && next.phase === "alert" && next.ackAt) {
      next.phase = "resolved";
      next.resolvedAt = now;
    }
    return next;
  }
  return { WINDOW_MS, create, step };
});
