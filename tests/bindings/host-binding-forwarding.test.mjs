/*
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
*/

import assert from "node:assert/strict";
import test from "node:test";
import {
  createBrowserCanvasHostBindings,
  createBrowserEventHostBindings,
} from "../../web/src/vir-host-bindings.js";
import { createJsCollectionHostBindings } from "../../web/src/host/vir-js-collection-bindings.js";

test("Canvas aliases forward exactly the declared arguments to the live receiver", () => {
  const bindings = createBrowserCanvasHostBindings();
  const drawRegion = bindings["browser.canvas2d.drawImageRegion"];
  const drawScaled = bindings["browser.canvas2d.drawImageScaled"];
  const canvas = {
    drawImage(...args) {
      assert.equal(this, canvas);
      return args;
    },
  };
  const image = {};
  assert.equal(drawRegion.length, 10);
  assert.deepEqual(drawRegion(canvas, image, 1, 2, 3, 4, 5, 6, 7, 8, "extra"),
    [image, 1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(drawScaled(canvas, image, 1, 2), [image, 1, 2, undefined, undefined]);

  const failure = new Error("native method failure");
  canvas.drawImage = () => { throw failure; };
  assert.throws(() => drawScaled(canvas, image, 1, 2, 3, 4), error => error === failure);
});

test("property writes and explicit void calls return undefined", () => {
  const bindings = createBrowserCanvasHostBindings();
  const events = createBrowserEventHostBindings();
  const values = createJsCollectionHostBindings();
  const marker = {};
  const canvas = {
    set fillStyle(value) { this.current = value; return marker; },
    get fillStyle() { return this.current; },
  };
  assert.equal(bindings["browser.canvas2d.setFillStyleValue"](canvas, marker), undefined);
  assert.equal(bindings["browser.canvas2d.getFillStyle"](canvas), marker);
  assert.equal(values["js.function.call0Void"](() => marker), undefined);
  assert.equal(events["browser.event.preventDefault"]({ preventDefault: () => marker }), marker);
  assert.equal(values["js.value.function.unary"](marker), marker);
});
