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

function createSignalState(lifecycle) {
  const controller = new AbortController();
  const retired = lifecycle.phase !== "active" || Boolean(lifecycle.signal?.aborted);
  if (retired) {
    controller.abort();
  }
  const signal = lifecycle.signal
    ? AbortSignal.any([lifecycle.signal, controller.signal])
    : controller.signal;
  hostContext().signalResources.set(signal, null);
  if (!retired && lifecycle.signal) {
    // Dispose resourcesFor(signal) promptly if lifecycle.signal aborts directly.
    AbortSignal.any([lifecycle.signal]).addEventListener(
      "abort",
      () => abortSignalState(controller, signal),
      { once: true, signal: controller.signal },
    );
  }
  return { controller, signal };
}

export function createErrorBoundaryHostBindings(lifecycle, React) {
  const BoundarySignalContext = getBoundarySignalContext(React);

  function HydrationGate({ staticFallback, children }) {
    const hydrated = React.useSyncExternalStore(
      subscribeNoop,
      getClientSnapshot,
      getServerSnapshot,
    );
    return hydrated ? children : staticFallback();
  }

  class VirErrorBoundary extends React.Component {
    constructor(props) {
      super(props);
      this._mounted = false;
      this._disposable = () => {
        abortSignalState(this.state.controller, this.state.signal);
      };
      this.state = {
        error: null,
        resetKey: props.resetKey,
        ...createSignalState(lifecycle),
      };
    }

    static getDerivedStateFromError(error) {
      // Box the thrown value so throwing `null` or `undefined` is still caught.
      return { error: { value: error } };
    }

    static getDerivedStateFromProps(props, state) {
      if (Object.is(props.resetKey, state.resetKey)) {
        return null;
      }
      return {
        error: null,
        resetKey: props.resetKey,
        ...createSignalState(lifecycle),
      };
    }

    componentDidMount() {
      this._mounted = true;
      if (lifecycle.phase !== "active" || lifecycle.signal?.aborted) {
        abortSignalState(this.state.controller, this.state.signal);
        return;
      }
      lifecycle.addDisposable(this._disposable, this._disposable);
      // React 19 StrictMode simulates unmount/remount on the same instance;
      // rotate an already-aborted controller when the boundary is healthy.
      if (!this.state.error && this.state.controller.signal.aborted) {
        this.setState((state) =>
          !state.error &&
          state.controller.signal.aborted &&
          lifecycle.phase === "active" &&
          !lifecycle.signal?.aborted
            ? createSignalState(lifecycle)
            : null,
        );
      }
    }

    componentDidUpdate(_prevProps, prevState) {
      if (prevState.controller !== this.state.controller) {
        abortSignalState(prevState.controller, prevState.signal);
      }
    }

    componentDidCatch(error, errorInfo) {
      try {
        abortSignalState(this.state.controller, this.state.signal);
      } catch (abortError) {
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
      this._mounted = false;
      lifecycle.removeDisposable(this._disposable);
      abortSignalState(this.state.controller, this.state.signal);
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
            !this._mounted ||
            lifecycle.phase !== "active" ||
            lifecycle.signal?.aborted
          ) {
            return;
          }
          this.setState((state) =>
            state.error === failure
              ? { error: null, ...createSignalState(lifecycle) }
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
        content,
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
