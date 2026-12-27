/*
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
*/

import assert from "node:assert/strict";
import test from "node:test";
import { hostCalls, optionalWrapper } from "../../scripts/bindings/optional-parameters.mjs";
import { renderStringEnums } from "../../scripts/bindings/unions.mjs";

const argument = (name, type, representation, optional) => ({
  name, type, modalities: { representation, passing: representation === "immediate" ? "value" : "borrowed" },
  ...(optional === undefined ? {} : { optional }),
});
const operation = (args, extra = {}) => ({
  id: "test.pen.draw", host: { target: "test.pen.draw" }, lean: { name: "draw" }, typescript: {},
  arguments: args, ...extra,
});
const shape = argument("shape", "Js.String", "js-resource");
const label = argument("label", "Js.String", "js-resource", {});
const width = argument("width", "Float", "immediate", {});

test("each argument count has its own host call", () => {
  const calls = hostCalls(operation([shape, label, width]));
  assert.deepEqual(calls.map((call) => call.host.target),
    ["test.pen.draw", "test.pen.drawWithLabel", "test.pen.drawWithWidth"]);
  assert.deepEqual(calls.map((call) => call.arguments.map(({ type }) => type)), [
    ["Js.String"], ["Js.String", "Js.String"],
    ["Js.String", "Lean.Vir.Js.UndefinedOr Js.String", "Float"],
  ]);
  const plain = operation([shape]);
  assert.deepEqual(hostCalls(plain), [plain]);
});

test("explicit host targets keep a published name for its exact call", () => {
  const hostTargets = ["test.pen.drawWithoutLabel", "test.pen.draw"];
  const calls = hostCalls(operation([shape, label], { hostTargets }));
  assert.deepEqual(calls.map((call) => [call.host.target, call.lean.name, call.arguments.length]),
    [["test.pen.drawWithoutLabel", "drawWithoutLabelRaw", 1], ["test.pen.draw", "drawRaw", 2]]);
  for (const targets of [["test.pen.draw"], ["test.pen.draw", "test.pen.draw"], ["test.pen.a", "test.pen.b"]]) {
    assert.throws(() => hostCalls(operation([shape, label], { hostTargets: targets })), /distinct host target/u);
  }
  assert.throws(() => hostCalls(operation([shape, label], { hostTargets: ["test.pen.draw", "test.ink.draw"] })),
    /outside test\.pen/u);
});

test("arguments that cannot be left out are rejected", () => {
  assert.throws(() => hostCalls(operation([width, shape])), /required argument after an optional one/u);
  assert.throws(() => hostCalls(operation([width, label])), /cannot leave out width before a later argument/u);
});

test("an optional enum gets its choices, unless one reads as an Option", () => {
  const rule = argument("rule", "Js.String", "js-resource", { enum: "Rule" });
  const args = [shape, rule];
  assert.equal(optionalWrapper(operation(args), args).binders[1].type, "Rule.Arg := none");
  const literals = (...names) => [{ name: "Rule", literals: names.map((name) => ({ value: name, lean: name })) }];
  const used = new Set(["Rule"]);
  assert.match(renderStringEnums(literals("odd", "even"), used).join("\n"),
    /abbrev «Rule»\.Arg\.«odd» : «Rule»\.Arg := _root_\.Option\.some \.«odd»/u);
  assert.doesNotMatch(renderStringEnums(literals("odd", "even")).join("\n"), /Arg/u);
  assert.throws(() => renderStringEnums(literals("odd", "none"), used), /\.none is ambiguous/u);
});
