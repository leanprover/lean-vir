/*
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
*/

// Types are checked by `npm run check:js-types`.

/** @import { BoundaryInterface, NativeDescriptor, NativeSignature } from "./internal-types.js" */
import { isImmediateHostScalar } from "./value-interfaces.js";

/** @param {BoundaryInterface} pair */
export function directJsArgumentSupported(pair) {
  if (directJsValueSupported(pair)) return true;
  if (pair.value.tag !== "function") return false;
  const { args, result } = /** @type {{ metadata: { signature: NativeSignature } }} */ (pair.native).metadata.signature;
  return pair.value.args.every((value, i) => directJsValueSupported({ native: /** @type {NativeDescriptor} */ (args[i]), value })) &&
    directJsValueSupported({ native: result, value: pair.value.result });
}

/** @param {BoundaryInterface} pair */
export function directJsResultSupported(pair) { return directJsValueSupported(pair); }

/** @param {BoundaryInterface} pair */
function directJsValueSupported(pair) {
  return pair.value.tag === "unit" || pair.value.tag === "jsReference" || isImmediateHostScalar(pair);
}
