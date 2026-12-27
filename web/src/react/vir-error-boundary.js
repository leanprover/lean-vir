/*
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
*/

import { callbackRetired, hostContext } from "../host-boundary.js";
import { collectCleanupError, throwCollectedErrors } from "../runtime/cleanup.js";

// Share one React context across duplicate SDK copies in the same realm so both
// native JS React children and Lean components read the exact same boundary signal.
const SIGNAL_CONTEXT_KEY = Symbol.for("lean-vir.react.boundarySignalContext.v1");

export function getBoundarySignalContext(React) {
  if (!Object.hasOwn(globalThis, SIGNAL_CONTEXT_KEY)) {
    const context = React.createContext(null);
    context.displayName = "VirBoundarySignal";
    Object.defineProperty(globalThis, SIGNAL_CONTEXT_KEY, {
      value: context,
    });
  }
  return globalThis[SIGNAL_CONTEXT_KEY];
}

export function useBoundarySignalFor(React) {
  return React.useContext(getBoundarySignalContext(React));
}

const subscribeNoop = () => () => {};
const getClientSnapshot = () => typeof document !== "undefined";
const getServerSnapshot = () => false;

function isRuntimeRetired(lifecycle, callback) {
  return (
    lifecycle.phase !== "active" ||
    Boolean(lifecycle.signal?.aborted) ||
    (typeof callback === "function" && callbackRetired(callback))
  );
}

function abortSignalState(controller, signal) {
  const errors = [];
  collectCleanupError(errors, () => {
    if (!controller.signal.aborted) controller.abort();
  });
  collectCleanupError(errors, () => hostContext().signalResources.get(signal)?.dispose());
  throwCollectedErrors(errors, "error boundary signal abort failed");
}

// Render-phase pure allocation: never registers lifecycle disposables or
// attaches AbortSignal listeners here so SSR, StrictMode double-renders, and
// discarded concurrent renders leak nothing.
function createSignalState(lifecycle) {
  const controller = new AbortController();
  if (lifecycle.phase !== "active" || lifecycle.signal?.aborted) {
    controller.abort();
  }
  const signal = lifecycle.signal
    ? AbortSignal.any([lifecycle.signal, controller.signal])
    : controller.signal;
  // WeakMap entry only; GC'd automatically if a render is discarded.
  hostContext().signalResources.set(signal, null);
  return { controller, signal };
}

export function createErrorBoundaryHostBindings(lifecycle, React) {
  const BoundarySignalContext = getBoundarySignalContext(React);
  const activeOwners = new WeakMap();

  function HydrationGate({ staticFallback, children }) {
    const hydrated = React.useSyncExternalStore(
      subscribeNoop,
      getClientSnapshot,
      getServerSnapshot,
    );
    return hydrated ? children : staticFallback();
  }

  // Passive unmount owner: unlike class componentWillUnmount (layout phase),
  // passive effects do NOT clean up on <Suspense> hide, and deferring unmount
  // release by one microtask lets React 19 StrictMode's synchronous
  // disconnectPassiveEffect -> reappearLayoutEffects -> reconnectPassiveEffects
  // replay keep the committed signal live for children without AbortError.
  function BoundarySignalOwner({ controller, signal, release, children }) {
    React.useEffect(() => {
      activeOwners.set(controller, (activeOwners.get(controller) ?? 0) + 1);
      return () => {
        const next = (activeOwners.get(controller) ?? 1) - 1;
        activeOwners.set(controller, next);
        queueMicrotask(() => {
          if ((activeOwners.get(controller) ?? 0) === 0) {
            release(controller, signal);
          }
        });
      };
    }, [controller, signal, release]);
    return children;
  }

  class VirErrorBoundary extends React.Component {
    constructor(props) {
      super(props);
      this._unmounted = false;
      this._attached = new WeakSet();
      this._releaseSignal = (controller, signal) => {
        this._attached.delete(controller);
        lifecycle.removeDisposable(controller);
        abortSignalState(controller, signal);
      };
      this.state = {
        error: null,
        fromError: false,
        resetKey: props.resetKey,
        ...createSignalState(lifecycle),
      };
    }

    static getDerivedStateFromError(error) {
      // Box the thrown value so throwing `null` or `undefined` is still caught.
      // Mark `fromError: true` so the immediately following getDerivedStateFromProps
      // during React's CaptureUpdate unwind adopts props.resetKey instead of
      // clearing the caught error.
      return { error: { value: error }, fromError: true };
    }

    static getDerivedStateFromProps(props, state) {
      if (state.fromError) {
        return { fromError: false, resetKey: props.resetKey };
      }
      if (Object.is(props.resetKey, state.resetKey)) {
        return null;
      }
      return {
        error: null,
        fromError: false,
        resetKey: props.resetKey,
        ...createSignalState(lifecycle),
      };
    }

    _attachSignal(controller, signal) {
      if (this._attached.has(controller) || controller.signal.aborted) {
        return;
      }
      if (lifecycle.phase !== "active" || lifecycle.signal?.aborted) {
        this._releaseSignal(controller, signal);
        return;
      }
      this._attached.add(controller);
      lifecycle.addDisposable(controller, () => {
        this._releaseSignal(controller, signal);
      });
      if (lifecycle.signal) {
        // Dispose resourcesFor(signal) promptly if lifecycle.signal aborts directly.
        AbortSignal.any([lifecycle.signal]).addEventListener(
          "abort",
          () => this._releaseSignal(controller, signal),
          { once: true, signal: controller.signal },
        );
      }
    }

    componentDidMount() {
      this._unmounted = false;
      if (!this.state.error) {
        this._attachSignal(this.state.controller, this.state.signal);
      }
    }

    componentDidUpdate(_prevProps, prevState) {
      if (prevState.controller !== this.state.controller) {
        this._releaseSignal(prevState.controller, prevState.signal);
      }
      if (!this.state.error) {
        this._attachSignal(this.state.controller, this.state.signal);
      }
    }

    componentDidCatch(error, errorInfo) {
      try {
        this._releaseSignal(this.state.controller, this.state.signal);
      } catch (abortError) {
        if (isRuntimeRetired(lifecycle, this.props.fallback)) {
          throw abortError;
        }
        console.error(abortError);
      }
      const onError = this.props.onError;
      if (
        onError === undefined ||
        isRuntimeRetired(lifecycle, this.props.fallback) ||
        callbackRetired(onError)
      ) {
        return;
      }
      const componentStack = typeof errorInfo?.componentStack === "string"
        ? errorInfo.componentStack
        : "";
      try {
        onError(error, componentStack);
      } catch (reportError) {
        if (isRuntimeRetired(lifecycle, onError)) {
          throw reportError;
        }
        console.error(reportError);
      }
    }

    componentWillUnmount() {
      this._unmounted = true;
      // Do NOT abort this.state.controller here: componentWillUnmount runs on
      // <Suspense> hide and StrictMode double-invoke while the committed signal
      // must remain live. BoundarySignalOwner handles real unmount release.
    }

    render() {
      const failure = this.state.error;
      if (failure !== null) {
        // Fatal runtime retirement must propagate to an outer host boundary
        // instead of re-entering a retired Lean fallback.
        if (isRuntimeRetired(lifecycle, this.props.fallback)) {
          throw failure.value;
        }
        const retry = () => {
          if (
            this._unmounted ||
            lifecycle.phase !== "active" ||
            lifecycle.signal?.aborted
          ) {
            return;
          }
          this.setState((state) =>
            state.error === failure
              ? { error: null, fromError: false, ...createSignalState(lifecycle) }
              : null,
          );
        };
        return this.props.fallback(failure.value, retry);
      }

      const content = this.props.staticFallback !== undefined
        ? React.createElement(HydrationGate, {
            staticFallback: this.props.staticFallback,
            children: this.props.children,
          })
        : this.props.children;

      return React.createElement(
        BoundarySignalContext.Provider,
        { value: this.state.signal },
        React.createElement(
          BoundarySignalOwner,
          {
            controller: this.state.controller,
            signal: this.state.signal,
            release: this._releaseSignal,
          },
          content,
        ),
      );
    }
  }

  return {
    "react.node.errorBoundary": (
      children,
      fallback,
      resetKey,
      onError,
      staticFallback,
    ) =>
      React.createElement(VirErrorBoundary, {
        children,
        fallback,
        resetKey,
        onError,
        staticFallback,
      }),
    "react.useBoundarySignal": () => React.useContext(BoundarySignalContext),
  };
}
