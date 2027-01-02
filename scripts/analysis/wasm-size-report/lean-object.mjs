/*
Copyright (c) 2027 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
*/

const areas = {
  runtime: "Lean C runtime",
  kernel: "Lean kernel support",
  util: "Lean utility support",
  library: "Lean library support",
};

// wasm_object_path records the exact Lean-relative path in the linker input.
// Only objects in that directory belong to Lean, regardless of their basename.
export function leanObject(input) {
  const match = /(?:^|\/)build\/upstream-probe\/obj\/lean\/(.+)\.o$/.exec(input);
  if (!match) return null;
  const source = match[1];
  if (source.startsWith("stage0/stdlib/")) {
    return {
      source,
      area: "Lean generated library support",
      label: source.replace(/^stage0\/stdlib\//, "Lean stage0/"),
    };
  }
  const [, group] = source.split("/");
  if (!source.startsWith("src/") || !Object.hasOwn(areas, group)) {
    throw new Error(`unclassified Lean object source ${source}`);
  }
  const area = source === "src/library/ir_interpreter.cpp" ? "Lean upstream IR interpreter" : areas[group];
  return { source, area, label: source.replace(/^src\//, "Lean/") };
}
