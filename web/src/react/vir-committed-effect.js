/*
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
*/

import * as React from "react";
import { callbackRetired, hostContext } from "../host-boundary.js";
import { collectCleanupError, throwCollectedErrors } from "../runtime/cleanup.js";

// A server has no insertion phase. Select once so hook order stays fixed.
const useBrowserInsertionEffect = typeof document === "undefined"
  ? () => {}
  : React.useInsertionEffect;

export function createCommittedEffectHostBindings(lifecycle) {
  return {
    "react.useCommittedEffectIsCurrent": (predicate) => Boolean(predicate()),
    "react.useCommittedEffect": (setup, deps, externalSignal, onSetupError) => {
      // Keep the dependency array shape fixed when externalSignal switches
      // between undefined and an AbortSignal.
      const tokenDeps = deps === undefined ? undefined : [externalSignal, ...deps];
      const token = React.useMemo(() => ({}), tokenDeps);
      const committed = React.useRef(null);

      // Insertion phase: pure JS ref identity only (never enters Wasm or aborts).
      // Survives hidden <Suspense> trees and retires before any new layout effect
      // can deliver a stale reply on replacement or unmount.
      useBrowserInsertionEffect(() => {
        committed.current = token;
        return () => {
          if (committed.current === token) committed.current = null;
        };
      }, [token]);

      // Passive phase: per-setup AbortController and retirement-safe cleanup.
      // StrictMode replays invoke a new setup closure with its own `live` flag
      // and controller, so an earlier setup can never become current again.
      React.useEffect(() => {
        if (lifecycle.phase !== "active" || callbackRetired(setup)) return undefined;
        if (externalSignal?.aborted) return undefined;

        let live = true;
        let controller = new AbortController();
        const sources = [controller.signal];
        if (lifecycle.signal) sources.push(lifecycle.signal);
        if (externalSignal) sources.push(externalSignal);
        const signal = sources.length === 1 ? controller.signal : AbortSignal.any(sources);

        const { signalResources } = hostContext();
        signalResources.set(signal, null);

        const isCurrent = () =>
          live &&
          committed.current === token &&
          !signal.aborted &&
          lifecycle.phase === "active" &&
          !callbackRetired(setup);

        const cleanup = () => {
          live = false;
          if (!controller) return;
          const current = controller;
          controller = null;
          const errors = [];
          collectCleanupError(errors, () => lifecycle.removeDisposable(cleanup));
          collectCleanupError(errors, () => current.abort());
          collectCleanupError(errors, () => signalResources.get(signal)?.dispose());
          throwCollectedErrors(errors, "committed effect cleanup failed");
        };

        lifecycle.addDisposable(cleanup, cleanup);
        try {
          setup(signal, isCurrent);
          return cleanup;
        } catch (error) {
          // Fatal runtime retirement must never be turned into a recoverable error.
          const fatal = lifecycle.phase !== "active" || callbackRetired(setup);
          const wasCurrent = !fatal && isCurrent();
          let cleanupError;
          let hasCleanupError = false;
          try {
            cleanup();
          } catch (err) {
            cleanupError = err;
            hasCleanupError = true;
          }
          if (fatal || onSetupError === undefined) {
            if (hasCleanupError) {
              throw new AggregateError(
                [error, cleanupError],
                "committed effect setup failed during cleanup",
              );
            }
            throw error;
          }
          if (wasCurrent && lifecycle.phase === "active" && !callbackRetired(onSetupError)) {
            if (hasCleanupError) {
              try {
                onSetupError(error);
              } catch (handlerError) {
                throw new AggregateError(
                  [handlerError, cleanupError],
                  "committed effect setup error handler failed after cleanup error",
                );
              }
              throw cleanupError;
            }
            onSetupError(error);
          } else if (hasCleanupError) {
            throw cleanupError;
          }
          return undefined;
        }
      }, [token]);
    },
  };
}
