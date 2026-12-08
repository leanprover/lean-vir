/*
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
*/

import assert from "node:assert/strict";
import test from "node:test";
import { loadBindingConfig } from "../../scripts/bindings/binding-config.mjs";
import { checkAncestorMethods, planNominalViews, renderNominalViews } from "../../scripts/bindings/nominal-views.mjs";

const config = await loadBindingConfig(new URL("../../Vir/Browser.bindings.json", import.meta.url).pathname);
const views = await planNominalViews(config);
const byName = new Map(views.map(view => [view.name, view]));

test("nominal views keep mixins and coerce through the constructor parent", () => {
  const html = byName.get("HTMLElement");
  assert.equal(html.direct[0].name, "Element");
  assert.ok(html.direct.some(view => view.name === "ElementCSSInlineStyle"));
  const printed = renderNominalViews([html, byName.get("Timeout")]);
  assert.match(printed, /instance : CoeOut HTMLElement Element/);
  assert.doesNotMatch(printed, /CoeOut HTMLElement ElementCSSInlineStyle|CoeOut Timeout/);
  assert.match(printed, /structure Timeout where\s+private mk ::\s+handle : Lean.Vir.JsHandle/);
});

test("the generator rejects a method hiding an ancestor method", () => {
  function method(namespace, name) {
    return { lean: { namespace, name }, receiver: { kind: "argument" }, arguments: [] };
  }
  assert.throws(() => checkAncestorMethods(views, [
    method("DOMNode", "replace"),
    method("HTMLElement", "replace"),
  ]), /HTMLElement inherits overlapping method replace/);
  assert.doesNotThrow(() => checkAncestorMethods(views, [
    method("DOMNode", "replace"),
    method("HTMLElement", "remove"),
  ]));
});
