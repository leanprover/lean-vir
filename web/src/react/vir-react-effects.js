/*
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
*/

import { registerHostCallRollback } from "../host-boundary.js";
import { collectCleanupError, throwCollectedErrors, throwWithCleanup } from "../runtime/cleanup.js";

export function createAbortableLayoutEffectBinding(lifecycle, useLayoutEffect) {
  return (setup, deps) => useLayoutEffect(() => {
    // Render only registers the hook. Ownership begins at committed setup.
    lifecycle.requireActive();
    let controller = new AbortController();
    const signal = controller.signal;
    const cleanup = () => {
      const owned = controller;
      if (owned === null) return;
      controller = null;
      const errors = [];
      collectCleanupError(errors, () => lifecycle.removeDisposable(cleanup));
      // Abort sets signal.aborted before invoking any reentrant listeners.
      collectCleanupError(errors, () => owned.abort());
      throwCollectedErrors(errors, "abortable layout cleanup failed");
    };
    try {
      lifecycle.addDisposable(cleanup, cleanup);
      registerHostCallRollback(cleanup);
      setup(signal);
      return cleanup;
    } catch (error) {
      throwWithCleanup(error, cleanup, "abortable layout setup failed during cleanup");
    }
  }, deps);
}
