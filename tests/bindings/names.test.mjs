/*
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
*/

import assert from "node:assert/strict";
import test from "node:test";
import { applyNames } from "../../scripts/bindings/binding-modalities.mjs";

const operation = {
  host: { target: "element.set" },
  arguments: [
    { name: "element", type: "Element" },
    { name: "name", type: "Lean.Vir.Js.String" },
    { name: "value", type: "Lean.Vir.Js.String" },
  ],
};

test("a configured name changes only its own argument", () => {
  const [named] = applyNames([operation], { "element.set": "name" });
  assert.deepEqual(named.arguments.map(({ type }) => type),
    ["Element", "Lean.Vir.Js.Name", "Lean.Vir.Js.String"]);
  assert.equal(operation.arguments[1].type, "Lean.Vir.Js.String");
  assert.deepEqual(applyNames([operation]), [operation]);
});

test("a configured name must be a string argument of a known target", () => {
  assert.throws(() => applyNames([operation], { "element.set": "element" }), /no Js\.String argument element/u);
  assert.throws(() => applyNames([operation], { "element.set": "missing" }), /no Js\.String argument missing/u);
  assert.throws(() => applyNames([operation], { "element.get": "name" }), /unknown targets: element\.get/u);
});
