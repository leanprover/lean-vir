/*
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
*/

import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { renderToString } from "react-dom/server";
import { build } from "esbuild";

import {
  createHostLifecycle,
  HostLifecycle,
  resourcesFor,
} from "../../web/src/host/vir-active-host-bindings.js";
import { VIR_CALLBACK_RETIRED } from "../../web/src/host-boundary.js";
import {
  createErrorBoundaryHostBindings,
  getBoundarySignalContext,
  useBoundarySignalFor,
} from "../../web/src/react/vir-error-boundary.js";
import {
  createBrowserReactHostBindings,
  useBoundarySignal,
} from "../../web/src/vir-react-host-bindings.js";

function markRetired(fn, isRetired) {
  Object.defineProperty(fn, VIR_CALLBACK_RETIRED, {
    get: isRetired,
    configurable: true,
  });
  return fn;
}

// Drive a VirErrorBoundary class instance through exact React class lifecycle
// transitions (constructor, getDerivedStateFromProps, getDerivedStateFromError,
// render, componentDidMount, componentDidUpdate, componentDidCatch,
// componentWillUnmount, and setState).
function mountBoundary(element) {
  const Component = element.type;
  let props = element.props;
  const instance = new Component(props);
  let unmounted = false;

  const applyUpdate = (updater) => {
    const prevProps = props;
    const prevState = instance.state;
    const patch = typeof updater === "function"
      ? updater(instance.state, props)
      : updater;
    if (patch === null || patch === undefined) return false;
    instance.state = { ...instance.state, ...patch };
    const rendered = instance.render();
    instance.componentDidUpdate?.(prevProps, prevState);
    return rendered;
  };

  const pendingSets = [];
  let inCommit = false;
  instance.setState = (updater) => {
    if (unmounted) return;
    if (inCommit) {
      pendingSets.push(updater);
      return;
    }
    applyUpdate(updater);
  };

  function flushPending() {
    while (pendingSets.length > 0 && !unmounted) {
      const next = pendingSets.shift();
      applyUpdate(next);
    }
  }

  let lastRendered = instance.render();
  inCommit = true;
  instance.componentDidMount?.();
  inCommit = false;
  flushPending();

  return {
    instance,
    get lastRendered() {
      return lastRendered;
    },
    render() {
      lastRendered = instance.render();
      return lastRendered;
    },
    update(nextElement) {
      assert.equal(nextElement.type, Component, "boundary component identity changed");
      const prevProps = props;
      const prevState = instance.state;
      props = nextElement.props;
      instance.props = props;
      const derived = Component.getDerivedStateFromProps?.(props, instance.state);
      if (derived !== null && derived !== undefined) {
        instance.state = { ...instance.state, ...derived };
      }
      lastRendered = instance.render();
      inCommit = true;
      instance.componentDidUpdate?.(prevProps, prevState);
      inCommit = false;
      flushPending();
      return lastRendered;
    },
    throwError(error, errorInfo = { componentStack: "\n    in FailingChild" }) {
      const derived = Component.getDerivedStateFromError(error);
      instance.state = { ...instance.state, ...derived };
      lastRendered = instance.render();
      inCommit = true;
      instance.componentDidCatch?.(error, errorInfo);
      inCommit = false;
      flushPending();
      return lastRendered;
    },
    strictRemount() {
      inCommit = true;
      instance.componentWillUnmount?.();
      instance.componentDidMount?.();
      inCommit = false;
      flushPending();
      lastRendered = instance.render();
      return lastRendered;
    },
    unmount() {
      unmounted = true;
      instance.componentWillUnmount?.();
    },
  };
}

test("useBoundarySignal returns null outside a boundary and shares one signal across Lean and JS children", () => {
  const lifecycle = createHostLifecycle();
  const bindings = createBrowserReactHostBindings(lifecycle);
  const BoundarySignalContext = getBoundarySignalContext(React);

  let outsideLean = "unset";
  let outsideJs = "unset";
  function OutsideProbe() {
    outsideLean = bindings["react.useBoundarySignal"]();
    outsideJs = useBoundarySignal();
    return React.createElement("span", null, "outside");
  }
  assert.equal(renderToString(React.createElement(OutsideProbe)), "<span>outside</span>");
  assert.equal(outsideLean, null);
  assert.equal(outsideJs, null);

  let insideLean = null;
  let insideJs = null;
  let insideDirect = null;
  let insideContext = null;
  function InsideProbe() {
    insideLean = bindings["react.useBoundarySignal"]();
    insideJs = useBoundarySignal();
    insideDirect = useBoundarySignalFor(React);
    insideContext = React.useContext(BoundarySignalContext);
    return React.createElement("span", null, "inside");
  }
  const tree = bindings["react.node.errorBoundary"](
    React.createElement(InsideProbe),
    () => React.createElement("span", null, "fallback"),
    undefined,
    undefined,
    undefined,
  );
  assert.equal(renderToString(tree), "<span>inside</span>");
  assert.ok(insideLean instanceof AbortSignal);
  assert.equal(insideLean, insideJs);
  assert.equal(insideLean, insideDirect);
  assert.equal(insideLean, insideContext);
  assert.equal(insideLean.aborted, false);
  lifecycle.dispose();
});

test("duplicate SDK bundle shares the same realm BoundarySignalContext symbol", async () => {
  const bundled = await build({
    entryPoints: [new URL("../../web/src/react/vir-error-boundary.js", import.meta.url).pathname],
    write: false,
    bundle: true,
    format: "esm",
  });
  const copy = await import(
    `data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString("base64")}`
  );
  assert.equal(
    copy.getBoundarySignalContext(React),
    getBoundarySignalContext(React),
  );
});

test("catches Error, null, and undefined verbatim, aborts signal before onError, and scopes retry per failure", () => {
  const lifecycle = createHostLifecycle();
  const bindings = createErrorBoundaryHostBindings(lifecycle, React);
  const events = [];
  const retries = [];
  const caught = [];

  const makeEl = (resetKey) =>
    bindings["react.node.errorBoundary"](
      React.createElement("span", null, "ok"),
      (err, retry) => {
        caught.push(err);
        retries.push(retry);
        return React.createElement("div", null, "fallback");
      },
      resetKey,
      (err, stack) => {
        events.push(["onError", err, stack]);
      },
      undefined,
    );

  const mounted = mountBoundary(makeEl("k1"));
  const signal1 = mounted.instance.state.signal;
  assert.equal(signal1.aborted, false);
  signal1.addEventListener("abort", () => events.push(["abort1"]));
  resourcesFor(signal1).defer(() => events.push(["resource1"]));

  // Throw `undefined` — boxed failure token must still catch it!
  mounted.throwError(undefined, { componentStack: "\n    in Child" });
  assert.equal(signal1.aborted, true);
  assert.deepEqual(events, [
    ["abort1"],
    ["resource1"],
    ["onError", undefined, "\n    in Child"],
  ]);
  assert.equal(caught.length, 1);
  assert.equal(caught[0], undefined);

  // Retry #1 recovers and allocates a fresh live signal.
  const retry1 = retries[0];
  retry1();
  assert.equal(mounted.instance.state.error, null);
  const signal2 = mounted.instance.state.signal;
  assert.notEqual(signal2, signal1);
  assert.equal(signal2.aborted, false);

  // Throw `null` with missing componentStack -> normalized to "".
  events.length = 0;
  mounted.throwError(null, {});
  assert.equal(signal2.aborted, true);
  assert.equal(caught.length, 2);
  assert.equal(caught[1], null);
  assert.deepEqual(events, [["onError", null, ""]]);

  // Stale retry #1 MUST NOT clear failure #2!
  retry1();
  assert.notEqual(mounted.instance.state.error, null);
  assert.equal(mounted.instance.state.error.value, null);

  // Failure #2's own retry clears it.
  retries[1]();
  assert.equal(mounted.instance.state.error, null);
  const signal3 = mounted.instance.state.signal;
  assert.equal(signal3.aborted, false);

  // Unmount aborts signal3 and removes lifecycle registration.
  mounted.unmount();
  assert.equal(signal3.aborted, true);
  assert.equal(lifecycle.debugResourceCounts().active, 0);

  // Retry after unmount is a safe no-op.
  retries[1]();
  lifecycle.dispose();
});

test("resetKey uses Object.is, clears errors, and synchronously aborts previous signal", () => {
  const lifecycle = createHostLifecycle();
  const bindings = createErrorBoundaryHostBindings(lifecycle, React);
  const aborted = [];

  const makeEl = (resetKey) =>
    bindings["react.node.errorBoundary"](
      React.createElement("span", null, "child"),
      () => React.createElement("span", null, "fallback"),
      resetKey,
      undefined,
      undefined,
    );

  const mounted = mountBoundary(makeEl(NaN));
  const sigNaN = mounted.instance.state.signal;
  sigNaN.addEventListener("abort", () => aborted.push("nan"));

  // Object.is(NaN, NaN) is true -> must NOT rotate signal!
  mounted.update(makeEl(NaN));
  assert.equal(mounted.instance.state.signal, sigNaN);
  assert.equal(sigNaN.aborted, false);

  // Changing resetKey while healthy rotates signal and synchronously aborts old one.
  mounted.update(makeEl("page-2"));
  assert.equal(sigNaN.aborted, true);
  assert.deepEqual(aborted, ["nan"]);
  const sigPage2 = mounted.instance.state.signal;
  assert.notEqual(sigPage2, sigNaN);
  assert.equal(sigPage2.aborted, false);

  // Catch error on page-2, then rotate resetKey to page-3 -> clears error and creates fresh signal.
  mounted.throwError(new Error("boom"));
  assert.equal(sigPage2.aborted, true);
  assert.notEqual(mounted.instance.state.error, null);

  mounted.update(makeEl("page-3"));
  assert.equal(mounted.instance.state.error, null);
  const sigPage3 = mounted.instance.state.signal;
  assert.notEqual(sigPage3, sigPage2);
  assert.equal(sigPage3.aborted, false);

  mounted.unmount();
  assert.equal(sigPage3.aborted, true);
  lifecycle.dispose();
});

test("StrictMode remount rotates aborted controller on healthy boundary and lifecycle disposal aborts active signal", () => {
  const lifecycle = createHostLifecycle();
  const bindings = createErrorBoundaryHostBindings(lifecycle, React);
  const disposed = [];

  const mounted = mountBoundary(
    bindings["react.node.errorBoundary"](
      React.createElement("span", null, "child"),
      () => React.createElement("span", null, "fallback"),
      undefined,
      undefined,
      undefined,
    ),
  );
  const sig1 = mounted.instance.state.signal;
  assert.equal(sig1.aborted, false);
  assert.equal(lifecycle.debugResourceCounts().active, 1);

  mounted.strictRemount();
  assert.equal(sig1.aborted, true);
  const sig2 = mounted.instance.state.signal;
  assert.notEqual(sig2, sig1);
  assert.equal(sig2.aborted, false);
  assert.equal(lifecycle.debugResourceCounts().active, 1);

  resourcesFor(sig2).defer(() => disposed.push("sig2"));
  lifecycle.dispose();
  assert.equal(sig2.aborted, true);
  assert.deepEqual(disposed, ["sig2"]);

  // Unmounting after lifecycle disposal is idempotent.
  mounted.unmount();
});

test("aborting lifecycle.signal directly disposes resourcesFor(boundarySignal)", () => {
  const parentController = new AbortController();
  const lifecycle = new HostLifecycle(parentController.signal);
  const bindings = createErrorBoundaryHostBindings(lifecycle, React);
  const disposed = [];

  const mounted = mountBoundary(
    bindings["react.node.errorBoundary"](
      React.createElement("span", null, "child"),
      () => React.createElement("span", null, "fallback"),
      undefined,
      undefined,
      undefined,
    ),
  );
  const sig = mounted.instance.state.signal;
  resourcesFor(sig).defer(() => disposed.push("resource"));

  parentController.abort();
  assert.equal(sig.aborted, true);
  assert.deepEqual(disposed, ["resource"]);
  mounted.unmount();
});

test("fatal runtime retirement skips onError and rethrows original error instead of calling Lean fallback", () => {
  const lifecycle = createHostLifecycle();
  const bindings = createErrorBoundaryHostBindings(lifecycle, React);
  let retired = false;
  let fallbackCalls = 0;
  let onErrorCalls = 0;

  const fallback = markRetired(() => {
    fallbackCalls++;
    return React.createElement("div", null, "lean-fallback");
  }, () => retired);
  const onError = markRetired(() => {
    onErrorCalls++;
  }, () => retired);

  const mounted = mountBoundary(
    bindings["react.node.errorBoundary"](
      React.createElement("span", null, "child"),
      fallback,
      undefined,
      onError,
      undefined,
    ),
  );

  // Simulate synchronous Wasm trap (VIR_CALLBACK_RETIRED flips true before lifecycle.dispose).
  const fatalTrap = new Error("wasm unreachable trap");
  retired = true;
  assert.throws(
    () => mounted.throwError(fatalTrap),
    (err) => err === fatalTrap,
  );
  assert.equal(fallbackCalls, 0);
  assert.equal(onErrorCalls, 0);

  // Even if React invokes componentDidCatch directly, onError stays skipped and signal aborts.
  mounted.instance.componentDidCatch(fatalTrap, { componentStack: "" });
  assert.equal(onErrorCalls, 0);
  assert.equal(mounted.instance.state.signal.aborted, true);

  mounted.unmount();
  lifecycle.dispose();
});

test("lifecycle disposal also causes render to rethrow caught errors rather than entering fallback", () => {
  const lifecycle = createHostLifecycle();
  const bindings = createErrorBoundaryHostBindings(lifecycle, React);
  let fallbackCalls = 0;

  const mounted = mountBoundary(
    bindings["react.node.errorBoundary"](
      React.createElement("span", null, "child"),
      () => {
        fallbackCalls++;
        return React.createElement("div", null, "fallback");
      },
      undefined,
      undefined,
      undefined,
    ),
  );
  lifecycle.dispose();

  const boom = new Error("post-disposal failure");
  assert.throws(
    () => mounted.throwError(boom),
    (err) => err === boom,
  );
  assert.equal(fallbackCalls, 0);
  mounted.unmount();
});

test("onError catches ordinary reporting errors via console.error but rethrows fatal traps", () => {
  const lifecycle = createHostLifecycle();
  const bindings = createErrorBoundaryHostBindings(lifecycle, React);
  const logged = [];
  const origError = console.error;
  console.error = (...args) => logged.push(args);

  try {
    let retired = false;
    const reportBoom = new Error("telemetry failed");
    const onError = markRetired(() => {
      throw reportBoom;
    }, () => retired);

    const mounted = mountBoundary(
      bindings["react.node.errorBoundary"](
        React.createElement("span", null, "child"),
        () => React.createElement("span", null, "fallback"),
        undefined,
        onError,
        undefined,
      ),
    );
    mounted.throwError(new Error("render boom"));
    assert.equal(logged.length, 1);
    assert.equal(logged[0][0], reportBoom);
    mounted.unmount();

    // If onError itself triggers fatal runtime retirement, rethrow it!
    const fatalReport = new Error("wasm trap inside onError");
    const fatalOnError = markRetired(() => {
      retired = true;
      throw fatalReport;
    }, () => retired);
    const mounted2 = mountBoundary(
      bindings["react.node.errorBoundary"](
        React.createElement("span", null, "child"),
        () => React.createElement("span", null, "fallback"),
        undefined,
        fatalOnError,
        undefined,
      ),
    );
    assert.throws(
      () => mounted2.throwError(new Error("render boom 2")),
      (err) => err === fatalReport,
    );
    mounted2.unmount();
  } finally {
    console.error = origError;
    lifecycle.dispose();
  }
});

test("staticFallback: none skips gate on SSR, while explicit empty staticFallback activates SSR/hydration gate", () => {
  const lifecycle = createHostLifecycle();
  const bindings = createErrorBoundaryHostBindings(lifecycle, React);
  let childRenders = 0;

  function LiveChild() {
    childRenders++;
    return React.createElement("p", null, "live");
  }

  // 1. staticFallback === undefined -> no gate, renders children directly on SSR!
  const directHtml = renderToString(
    bindings["react.node.errorBoundary"](
      React.createElement(LiveChild),
      () => React.createElement("p", null, "fallback"),
      undefined,
      undefined,
      undefined,
    ),
  );
  assert.equal(directHtml, "<p>live</p>");
  assert.equal(childRenders, 1);

  // 2. staticFallback === () => undefined -> explicit empty static fallback activates SSR gate!
  let staticCalls = 0;
  const emptyGateHtml = renderToString(
    bindings["react.node.errorBoundary"](
      React.createElement(LiveChild),
      () => React.createElement("p", null, "fallback"),
      undefined,
      undefined,
      () => {
        staticCalls++;
        return undefined;
      },
    ),
  );
  assert.equal(emptyGateHtml, "");
  assert.equal(staticCalls, 1);
  assert.equal(childRenders, 1, "gated LiveChild must not render during SSR");

  // 3. staticFallback === () => <span>ssr</span> -> renders static fallback on SSR!
  const customGateHtml = renderToString(
    bindings["react.node.errorBoundary"](
      React.createElement(LiveChild),
      () => React.createElement("p", null, "fallback"),
      undefined,
      undefined,
      () => React.createElement("span", null, "ssr"),
    ),
  );
  assert.equal(customGateHtml, "<span>ssr</span>");
  assert.equal(childRenders, 1);

  lifecycle.dispose();
});

test("HydrationGate useSyncExternalStore switches from staticFallback during hydration to children on client", () => {
  let snapshotMode = "server";
  const driverReact = {
    Component: React.Component,
    createContext: React.createContext,
    createElement: React.createElement,
    useContext: React.useContext,
    useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot) {
      const unsubscribe = subscribe(() => {});
      assert.equal(typeof unsubscribe, "function");
      unsubscribe();
      return snapshotMode === "server" ? getServerSnapshot() : getSnapshot();
    },
  };

  const lifecycle = createHostLifecycle();
  const bindings = createErrorBoundaryHostBindings(lifecycle, driverReact);

  const liveNode = React.createElement("p", null, "live");
  const el = bindings["react.node.errorBoundary"](
    liveNode,
    () => React.createElement("p", null, "fallback"),
    undefined,
    undefined,
    () => undefined,
  );
  const mounted = mountBoundary(el);
  const gateEl = mounted.lastRendered.props.children;
  const HydrationGate = gateEl.type;

  // Hydration pass (server snapshot) -> returns explicit undefined (empty!).
  snapshotMode = "server";
  assert.equal(HydrationGate(gateEl.props), undefined);

  // Client pass without document -> stays on staticFallback.
  const hadDocument = Object.hasOwn(globalThis, "document");
  const previousDocument = globalThis.document;
  try {
    delete globalThis.document;
    snapshotMode = "client";
    assert.equal(HydrationGate(gateEl.props), undefined);

    // Client pass with document -> renders live children!
    globalThis.document = {};
    assert.equal(HydrationGate(gateEl.props), liveNode);
  } finally {
    if (!hadDocument) delete globalThis.document;
    else globalThis.document = previousDocument;
    mounted.unmount();
    lifecycle.dispose();
  }
});
