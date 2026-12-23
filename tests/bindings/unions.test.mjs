/*
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
*/

import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { leanType } from "../../scripts/bindings/binding-modalities.mjs";
import { planNominalViews, renderNominalViews } from "../../scripts/bindings/nominal-views.mjs";
import { loadGeneratedOperations } from "../../scripts/bindings/typescript-to-lean.mjs";
import { repositoryRoot } from "../../scripts/repository-paths.mjs";

const { config, generation, operations } =
  await loadGeneratedOperations(resolve(repositoryRoot, "Vir/Browser.bindings.json"));

async function withDeclarations(text, run) {
  const directory = await mkdtemp(join(tmpdir(), "vir-unions-"));
  try {
    const declarations = join(directory, "unions.d.ts");
    await writeFile(declarations, text);
    await run((unions) => planNominalViews({
      roots: [{ upstream: { declarations: [declarations] } }],
      generation: {
        resources: { Leaf: { lean: "LeafView", representation: "view", semantics: "preserving", reason: "test" } },
        abiProfile: generation.abiProfile,
        views: { objects: ["Leaf"], unions },
      },
    }));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

const declarations = `
interface Leaf { readonly id: string }
interface Unbound {}
type Inner = Leaf | string;
type Outer = Inner | number;
interface Box {
  mode: boolean | "on-demand";
  other: Leaf | Unbound;
  list: Leaf[] | string;
  add(...items: (Leaf | string)[]): void;
}
`;

test("a union lists the arms of an alias, property or rest parameter", async () => {
  await withDeclarations(declarations, async (plan) => {
    const printed = renderNominalViews(await plan({
      Any3: { declaration: "Outer", arms: ["Leaf", "string", "number"] },
      Mode: { declaration: "Box.mode", arms: ["boolean", "'on-demand'"] },
      Item: { declaration: "Box.add.items", arms: ["string", "Leaf"] },
    }));
    assert.match(printed, /The TypeScript union `Leaf \| string \| number`/u);
    assert.match(printed, /instance : Coe LeafView Any3 where/u);
    assert.match(printed, /instance : Coe Lean\.Vir\.Js\.String Any3 where/u);
    assert.match(printed, /instance : Coe \(Lean\.Vir\.Js Float\) Any3 where/u);
    assert.match(printed, /instance : Coe \(Lean\.Vir\.Js Bool\) Mode where/u);
    assert.match(printed, /def Mode\.onDemand : Lean\.Vir\.RuntimeM Mode := do\n.*ofString "on-demand"/u);
    assert.match(printed, /def Item\.as\? /u);
    // A coercion mentions the arm's view, so every view comes first.
    assert.ok(printed.indexOf("structure LeafView") < printed.indexOf("instance : Coe"));
  });
});

test("a union rejects arms that differ from TypeScript, unbound arms and unsupported shapes", async () => {
  await withDeclarations(declarations, async (plan) => {
    await assert.rejects(plan({ Any3: { declaration: "Outer", arms: ["Leaf", "string"] } }),
      /union Any3 must list the arms of Outer: Leaf, string, number/u);
    await assert.rejects(plan({ Mode: { declaration: "Box.mode", arms: ["boolean", "string"] } }),
      /union Mode must list the arms of Box\.mode: boolean, 'on-demand'/u);
    await assert.rejects(plan({ Bad: { declaration: "Box.missing", arms: ["Leaf"] } }),
      /union Bad needs one TypeScript declaration Box\.missing, found 0/u);
    await assert.rejects(plan({ Bad: { declaration: "Box.other", arms: ["Leaf", "Unbound"] } }),
      /union Bad arm Unbound has no Lean view/u);
    await assert.rejects(plan({ Bad: { declaration: "Box.list", arms: ["Leaf", "string"] } }),
      /unsupported union arm Leaf\[\]/u);
  });
});

test("a member whose type is a configured union needs no override", () => {
  const primitive = (name) => ({ kind: "primitive", name });
  const ref = (id) => ({ kind: "ref", id });
  assert.equal(leanType({ kind: "union", options: [ref("CanvasPattern"), primitive("string"), ref("CanvasGradient")] },
    generation).lean, "CanvasStyle");
  assert.throws(() => leanType({ kind: "union", options: [primitive("string"), ref("CanvasGradient")] }, generation),
    /unsupported faithful translation/u);
  for (const id of ["browser.canvas2d.getFillStyle", "browser.canvas2d.setStrokeStyleValue", "browser.htmlElement.setHidden"]) {
    const operation = operations.find((item) => item.id === id);
    assert.equal(operation.exception, undefined, id);
    assert.equal(operation.semantics.relation, "preserving", id);
  }
  assert.deepEqual(Object.keys(config.generation.views.unions),
    ["CanvasImageSource", "CanvasStyle", "HiddenState", "NodeOrText"]);
});
