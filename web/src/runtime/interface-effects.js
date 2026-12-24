/*
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
*/

// Types are checked by `npm run check:js-types`.

/** @import { Effect } from "./internal-types.js" */

/** @type {ReadonlySet<unknown>} */
const EFFECT_LABELS = new Set(["pure", "runtime", "dom", "react"]);

/**
 * @param {unknown} effect
 * @returns {effect is Effect}
 */
export function isInterfaceEffectLabel(effect) {
  return EFFECT_LABELS.has(effect);
}

/**
 * @param {unknown} effect
 * @param {string} label
 */
export function requireInterfaceEffect(effect, label) {
  if (!isInterfaceEffectLabel(effect)) {
    throw new Error(`${label} must be one of pure, runtime, dom, or react`);
  }
  return effect;
}

/** @param {Effect} effect */
export function isEffectfulInterfaceEffect(effect) {
  return requireInterfaceEffect(effect, "effect") !== "pure";
}

/** @param {Effect} effect */
export function interfaceEffectRuntimeTag(effect) {
  // Wire tags shared by package summaries and the closure ABI. Tag 1 is Lean's
  // IO, which the Wasm runtime uses only for module initializers.
  switch (requireInterfaceEffect(effect, "effect")) {
    case "pure": return 0;
    default: return 2; // RuntimeM, DomM, ReactM
  }
}

/** @param {Effect} effect */
export function formatInterfaceEffect(effect) {
  switch (requireInterfaceEffect(effect, "effect")) {
    case "pure":
      return "";
    case "runtime":
      return "RuntimeM";
    case "dom":
      return "DomM";
    case "react":
      return "ReactM";
    default:
      return "";
  }
}

/** @param {Effect} effect */
export function formatInterfaceEffectPrefix(effect) {
  const label = formatInterfaceEffect(effect);
  return label === "" ? "" : `${label} `;
}

/** @param {Effect} effect */
export function formatInterfaceEffectSuffix(effect) {
  const label = formatInterfaceEffect(effect);
  return label === "" ? "" : ` ${label}`;
}
