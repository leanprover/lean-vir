/*
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
*/

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { attachThrows } from "../../scripts/bindings/binding-modalities.mjs";
import { renderProviderForwards } from "../../scripts/bindings/provider-forwards.mjs";
import { loadGeneratedOperations } from "../../scripts/bindings/typescript-to-lean.mjs";
import { createBrowserHostBindings } from "../../web/src/vir-host-bindings.js";
import { VIR_HOST_DISPOSE } from "../../web/src/host-boundary.js";
import { canRecover } from "../../web/src/runtime/recoverable.js";

const browserPath = new URL("../../Vir/Browser.bindings.json", import.meta.url).pathname;
const { config, operations } = await loadGeneratedOperations(browserPath);
const byTarget = new Map(operations.map((operation) => [operation.host.target, operation]));
const fresh = (target) => structuredClone(byTarget.get(target));
const generation = (throws) => ({ providers: config.generation.providers, throws });

test("each documented failure names a generated provider and exact error names", () => {
  const matches = [fresh("browser.element.matches")];
  attachThrows(matches, generation({ "browser.element.matches": { failure: "a SyntaxError", names: ["SyntaxError"] } }));
  assert.equal(matches[0].recoverable, true);
  assert.deepEqual(matches[0].throws, { failure: "a SyntaxError", names: ["SyntaxError"] });
  for (const [target, entry, message] of [
    ["browser.element.missing", { failure: "x", names: ["Error"] }, /browser\.element\.missing names no generated operation/u],
    ["browser.timer.setTimeout", { failure: "x", names: ["Error"] }, /documents a binding whose throw Lean cannot recover/u],
    ["browser.element.cast", { failure: "x", names: ["Error"] }, /documents a cast, which never throws/u],
    ["browser.document.current", { failure: "x", names: ["Error"] }, /documents a binding whose throw Lean cannot recover/u],
    ["browser.element.matches", { names: ["SyntaxError"] }, /must describe its failure/u],
    ["browser.element.matches", { failure: "  ", names: ["SyntaxError"] }, /must describe its failure/u],
    ["browser.element.matches", { failure: "x", names: [] }, /names must list distinct error names/u],
    ["browser.element.matches", { failure: "x", names: ["SyntaxError", "SyntaxError"] }, /names must list distinct error names/u],
    ["browser.element.matches", { failure: "x", names: ["syntax error"] }, /names must list distinct error names/u],
    ["browser.element.matches", { failure: "x", names: ["SyntaxError"], effects: "none" }, /unsupported field effects/u],
  ]) {
    const records = [fresh(byTarget.has(target) ? target : "browser.element.matches")];
    assert.throws(() => attachThrows(records, generation({ [target]: entry })), message, target);
  }
  // Without generated providers nothing is recoverable, so nothing can be documented.
  assert.throws(() => attachThrows([fresh("browser.element.matches")],
    { throws: { "browser.element.matches": { failure: "x", names: ["SyntaxError"] } } }),
    /documents a binding whose throw Lean cannot recover/u);
  const plain = [fresh("browser.element.matches")];
  attachThrows(plain, { throws: {} });
  assert.equal(plain[0].recoverable, false);
  assert.throws(() => attachThrows([], { providers: null }), /providers must be an object/u);
});

test("an effect that Lean cannot catch in is never recoverable", () => {
  for (const id of ["io", "pure"]) {
    const matches = fresh("browser.element.matches");
    matches.effect = { ...matches.effect, id };
    attachThrows([matches], generation(undefined));
    assert.equal(matches.recoverable, false);
    assert.doesNotMatch(renderProviderForwards(config.generation.providers, [matches]), /recoverable/u);
    assert.throws(() => attachThrows([matches],
      generation({ "browser.element.matches": { failure: "x", names: ["SyntaxError"] } })),
    /documents a binding whose throw Lean cannot recover/u);
    const timer = fresh("browser.timer.setTimeout");
    timer.effect = { ...timer.effect, id };
    assert.throws(() => attachThrows([timer], { recoverableProviders: ["browser.timer.setTimeout"] }),
      /which Lean cannot catch in/u);
  }
});

test("every generated member access opts in to recovery; globals and casts do not", () => {
  const source = renderProviderForwards(config.generation.providers, operations);
  assert.match(source, /^import \{ recoverable \} from "\.\.\/\.\.\/runtime\/recoverable\.js";$/mu);
  const entries = source.split("\n").filter((line) => /^  "[^"]+": /u.test(line));
  assert.ok(entries.length > 300);
  for (const line of entries) {
    const access = byTarget.get(line.match(/^  "([^"]+)"/u)[1]).access?.kind;
    const wrapped = /^  "[^"]+": recoverable\(.*\),$/u.test(line);
    assert.equal(wrapped, access !== "global" && access !== "brand", line);
  }
});

test("the Lean documentation says whether each browser throw can be caught", async () => {
  const dom = await readFile(new URL("../../Vir/Browser/Generated/Dom.lean", import.meta.url), "utf8");
  assert.match(dom, /Throws a SyntaxError DOMException for an invalid selector; a Lean `catch` receives it as `\.js value`\./u);
  const window = await readFile(new URL("../../Vir/Browser/Generated/Window.lean", import.meta.url), "utf8");
  assert.match(window, /`browser\.timer\.setTimeout`\. Lean cannot recover from a JavaScript throw from this binding: /u);
  // The 20 hand-written browser bindings and the 3 global lookups carry the
  // note. Casts never throw, so they do not.
  let notes = 0;
  for (const family of ["Canvas", "Dom", "Events", "Window", "WebGL"]) {
    const text = await readFile(new URL(`../../Vir/Browser/Generated/${family}.lean`, import.meta.url), "utf8");
    notes += text.split("Lean cannot recover from a JavaScript throw").length - 1;
  }
  assert.equal(notes, operations.filter((operation) =>
    operation.recoverable === false && operation.access?.kind !== "brand").length);
  assert.equal(notes, 23);
});

test("each record's recoverability matches the shipped provider in every library", async (t) => {
  const host = createBrowserHostBindings();
  t.after(() => host[VIR_HOST_DISPOSE]());
  let checked = 0;
  for (const library of ["Browser", "Js", "Infoview/Client", "Infoview/Panel"]) {
    const { operations: records } = await loadGeneratedOperations(
      new URL(`../../Vir/${library}.bindings.json`, import.meta.url).pathname);
    for (const record of records) {
      const provider = host[record.host.target];
      if (provider === undefined) continue;
      assert.equal(record.recoverable, canRecover(provider), `${library} ${record.host.target}`);
      checked++;
    }
  }
  assert.ok(checked > 500, `checked ${checked}`);
  // React providers come from a factory that needs React; none opts in.
  const { operations: react } = await loadGeneratedOperations(
    new URL("../../Vir/React.bindings.json", import.meta.url).pathname);
  assert.ok(react.every((record) => record.recoverable === false));
  for (const file of ["../../web/src/vir-react-host-bindings.js", "../../web/src/react/vir-react-root.js"]) {
    assert.doesNotMatch(await readFile(new URL(file, import.meta.url), "utf8"), /recoverable/u, file);
  }
});

test("hand-written recoverable providers must be listed and must exist", () => {
  const records = [fresh("browser.timer.setTimeout"), fresh("browser.element.matches")];
  attachThrows(records, { providers: config.generation.providers, recoverableProviders: ["browser.timer.setTimeout"] });
  assert.equal(records[0].recoverable, true);
  assert.throws(() => attachThrows([fresh("browser.element.matches")],
    { providers: config.generation.providers, recoverableProviders: ["browser.element.matches"] }),
  /is already a generated provider/u);
  assert.throws(() => attachThrows([fresh("browser.element.matches")], { recoverableProviders: ["missing.target"] }),
    /names no operation/u);
  assert.throws(() => attachThrows([], { recoverableProviders: ["a", "a"] }), /distinct host targets/u);
});
