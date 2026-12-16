/*
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
*/
import assert from "node:assert/strict";
import test from "node:test";
import { createAbortableLayoutEffectBinding } from "../../web/src/react/vir-react-effects.js";
import { createHostLifecycle } from "../../web/src/host/vir-active-host-bindings.js";
import { createBrowserEventHostBindings } from "../../web/src/host/vir-dom-host-bindings.js";
import { beginHostCallTransaction, abortHostCallTransaction } from "../../web/src/host-boundary.js";

const guard = createBrowserEventHostBindings()["browser.abortSignal.unlessAborted"];
const aborted = createBrowserEventHostBindings()["browser.abortSignal.aborted"];

function harness() {
  const lifecycle = createHostLifecycle();
  let pending;
  const hook = createAbortableLayoutEffectBinding(lifecycle, (setup, deps) => {
    pending = { setup, deps };
  });
  return { lifecycle, hook, pending: () => pending };
}

test("registration preserves dependency identity and render acquires nothing", () => {
  const h = harness();
  for (const deps of [undefined, [], [NaN, -0, {}]]) {
    h.hook(() => assert.fail("render ran setup"), deps);
    assert.equal(h.pending().deps, deps);
    assert.equal(h.lifecycle.debugResourceCounts().active, 0);
  }
});

test("fresh committed setups, native idempotent cleanup, abort-listener reentry", () => {
  const h = harness();
  const signals = [];
  let calls = 0;
  h.hook(signal => {
    signals.push(signal);
    // Registered before the guard's own retirement listener.
    signal.addEventListener("abort", () => callback("late"));
    const callback = guard(signal, () => calls++);
    callback("active");
  }, []);
  const first = h.pending().setup();
  first(); first();
  assert.equal(calls, 1);
  assert.equal(aborted(signals[0]), true);
  assert.equal(h.lifecycle.debugResourceCounts().active, 0);
  const second = h.pending().setup();
  assert.notEqual(signals[0], signals[1]);
  assert.equal(aborted(signals[1]), false);
  h.lifecycle.dispose();
  second();
  assert.equal(calls, 2);
  assert.equal(aborted(signals[1]), true);
  assert.throws(() => h.pending().setup(), /disposed/);
});

test("setup failure rolls back ownership and preserves exact primary error", () => {
  const h = harness();
  const primary = {};
  let signal;
  h.hook(value => { signal = value; throw primary; }, undefined);
  assert.throws(() => h.pending().setup(), error => error === primary);
  assert.equal(signal.aborted, true);
  assert.equal(h.lifecycle.debugResourceCounts().active, 0);
});

test("modeled cleanup fault preserves primary-first aggregate and closes ownership", () => {
  const h = harness();
  const primary = new Error("setup");
  const cleanupFailure = new Error("modeled abort failure");
  const Original = globalThis.AbortController;
  globalThis.AbortController = class extends Original {
    abort() { super.abort(); throw cleanupFailure; }
  };
  try {
    h.hook(() => { throw primary; }, []);
    assert.throws(() => h.pending().setup(), error =>
      error instanceof AggregateError && error.errors[0] === primary &&
      error.errors[1] === cleanupFailure);
    assert.equal(h.lifecycle.debugResourceCounts().active, 0);
    h.lifecycle.dispose();
  } finally { globalThis.AbortController = Original; }
});

test("modeled unregister failure still attempts native abort and cannot reopen cleanup", () => {
  const h = harness();
  const failure = new Error("modeled unregister failure");
  let signal;
  h.hook(value => { signal = value; }, []);
  const cleanup = h.pending().setup();
  h.lifecycle.removeDisposable = () => { throw failure; };
  assert.throws(cleanup, error => error === failure);
  assert.equal(signal.aborted, true);
  cleanup();
  h.lifecycle.dispose();
});

test("active void wrapper preserves argument/error, retirement removes callback listener", () => {
  const controller = new AbortController();
  const argument = {};
  const failure = {};
  let removed = 0;
  const remove = controller.signal.removeEventListener.bind(controller.signal);
  controller.signal.removeEventListener = (...args) => { removed++; remove(...args); };
  const callback = guard(controller.signal, value => {
    assert.equal(value, argument);
    throw failure;
  });
  assert.throws(() => callback(argument), error => error === failure);
  controller.abort();
  assert.equal(callback(argument), undefined);
  assert.equal(removed, 1);
  assert.equal(guard(controller.signal, () => assert.fail("retired"))(), undefined);
});

test("host-call rollback retires guards and newly committed request setup", () => {
  const h = harness();
  let signal;
  let callback;
  h.hook(value => {
    signal = value;
    callback = guard(value, () => assert.fail("rolled back"));
  }, []);
  const transaction = beginHostCallTransaction();
  const cleanup = h.pending().setup();
  abortHostCallTransaction(transaction);
  assert.equal(signal.aborted, true);
  assert.equal(callback(undefined), undefined);
  cleanup();
  assert.equal(h.lifecycle.debugResourceCounts().active, 0);
});

test("guards share one abort listener and rollback retires only its own guard", () => {
  const controller = new AbortController();
  const { signal } = controller;
  const add = signal.addEventListener.bind(signal);
  let subscriptions = 0;
  signal.addEventListener = (...args) => { subscriptions++; add(...args); };
  const calls = [];
  const callback = value => calls.push(value);
  const first = guard(signal, callback);
  const transaction = beginHostCallTransaction();
  const second = guard(signal, callback);
  abortHostCallTransaction(transaction);
  first(1);
  second(2);
  first(3);
  controller.abort();
  first(4);
  assert.equal(subscriptions, 1);
  assert.deepEqual(calls, [1, 3]);
});

test("AbortSignal.any preserves input order and native first reason across both branches", async () => {
  const compose = createBrowserEventHostBindings()["browser.abortSignal.any"];
  const first = new AbortController();
  const second = new AbortController();
  const signals = [first.signal, second.signal];
  const combined = compose(signals);
  const retired = guard(combined, () => assert.fail("retired continuation"));
  const success = Promise.resolve(1).then(retired, retired);
  const failure = Promise.reject(2).then(retired, retired);
  const reason = {};
  second.abort(reason);
  first.abort({});
  assert.equal(combined.reason, reason);
  assert.equal(compose(signals).reason, first.signal.reason);
  assert.equal(compose([]).aborted, false);
  assert.deepEqual(await Promise.all([success, failure]), [undefined, undefined]);
});

test("synthetic events cannot retire an active signal or consume the real abort listener", () => {
  const controller = new AbortController();
  let calls = 0;
  const callback = guard(controller.signal, () => ++calls);
  controller.signal.dispatchEvent(new Event("abort"));
  assert.equal(callback(), undefined);
  assert.equal(calls, 1);
  controller.abort();
  callback();
  assert.equal(calls, 1);
});

test("server rendering acquires no controller or callback", async () => {
  const { createElement } = await import("react");
  const { renderToString } = await import("react-dom/server");
  const { createBrowserReactHostBindings } = await import("../../web/src/vir-react-host-bindings.js");
  const lifecycle = createHostLifecycle();
  const hook = createBrowserReactHostBindings(lifecycle)["react.useAbortableLayoutEffect"];
  function Server() {
    hook(() => assert.fail("ran setup on server"), []);
    return "ready";
  }
  assert.equal(renderToString(createElement(Server)), "ready");
  assert.equal(lifecycle.debugResourceCounts().active, 0);
});

test("guard preserves ordinary native callable proxies and rechecks abort after reflection", () => {
  const controller = new AbortController();
  const values = [];
  const fn = value => values.push(value);
  guard(controller.signal, new Proxy(fn, { get: () => true }))(1);
  guard(controller.signal, new Proxy(fn, {
    getOwnPropertyDescriptor() { throw new Error("opaque callable"); },
  }))(2);
  guard(controller.signal, new Proxy(fn, {
    getOwnPropertyDescriptor() { controller.abort(); },
  }))(3);
  assert.deepEqual(values, [1, 2]);
});
