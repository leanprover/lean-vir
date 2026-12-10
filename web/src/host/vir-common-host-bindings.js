/*
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
*/

import { createJsValueHostBindings, methodBindings } from "./vir-js-value-bindings.js";
import { createJsCollectionHostBindings } from "./vir-js-collection-bindings.js";

export function createCommonHostBindings() {
  return {
    ...createJsValueHostBindings(),
    ...createJsCollectionHostBindings(),
    "js.strictEqual": (left, right) => left === right,
  };
}

export function createConsoleHostBindings() {
  return {
    "browser.console.current": () => browserConsole(),
    ...methodBindings("browser.console", { error: 1, log: 1 }),
  };
}

function browserConsole() {
  const consoleValue = globalThis.console;
  if (!consoleValue || typeof consoleValue.log !== "function") {
    throw new Error(
      "browser.console host binding requires globalThis.console or explicit hostBindings",
    );
  }
  return consoleValue;
}
