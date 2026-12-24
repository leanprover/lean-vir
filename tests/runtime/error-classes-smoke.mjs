/*
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
*/

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { createVirRuntime, LeanArgumentError, LeanError } from "../../web/src/vir-runtime-node.js";
import { assert, generateIrPackage, join, readFile } from "./shared.mjs";

const temp = await mkdtemp(join(tmpdir(), "vir-error-classes-"));
try {
  const file = join(temp, "errors.irpkg");
  await generateIrPackage("ErrorClasses", new URL("ErrorClasses.lean", import.meta.url), file, "marked");
  let readHost, runHost;
  const runtime = await createVirRuntime({
    wasmBytes: await readFile(new URL("../../web/public/vir-upstream.wasm", import.meta.url)),
    irPackageSet: [await readFile(file)],
    hostBindings: {
      "test.read": () => readHost(),
      "test.run": callback => runHost(callback),
      "test.throw": value => { throw value; },
    },
  });
  const call = (name, ...args) => runtime.call(`ErrorClasses.${name}`, ...args);
  const caught = run => {
    try { run(); } catch (error) { return error; }
    assert.fail("expected an error");
  };
  const isLeanError = (error, message) => {
    assert.ok(error instanceof LeanError && error instanceof Error);
    assert.equal(error.name, "LeanError");
    assert.equal(error.message, message);
    assert.equal(String(error), `LeanError: ${message}`);
  };
  const isArgumentError = (error, argument, index, message) => {
    assert.ok(error instanceof LeanArgumentError && error instanceof TypeError, String(error));
    assert.equal(error.name, "LeanArgumentError");
    assert.equal(error.argument, argument);
    assert.equal(error.index, index);
    assert.match(error.message, message);
  };
  try {
    // Lean's own errors, from each way to call.
    for (const invoke of [
      () => call("fail", "no luck"),
      () => runtime.callWith({}, "ErrorClasses.fail", "no luck"),
      () => runtime.callTimed("ErrorClasses.fail", "no luck"),
    ]) isLeanError(caught(invoke), "no luck");
    runHost = callback => callback(8);
    isLeanError(caught(() => call("callback", 7)), "over the limit");
    assert.equal(call("caughtName"), "LeanError");

    // A JavaScript value that Lean does not catch keeps its identity.
    for (const value of [new RangeError("host"), null, "text"])
      assert.ok(Object.is(caught(() => call("rethrow", value)), value));

    // The caller's arguments, named after the Lean parameters.
    isArgumentError(caught(() => call("add", 1, -1)), "right", 1, /argument right must be non-negative/);
    isArgumentError(caught(() => call("add", "x", -1)), "left", 0, /argument left must be a decimal string/);
    isArgumentError(caught(() => call("fail", 3)), "message", 0, /must be a string/);
    isArgumentError(caught(() => call("total", {})), "points", 0, /must be an array/);
    isArgumentError(caught(() => call("total", [{ x: 1n, weight: "1" }])), "points", 0,
      /points\[0\]\.weight must be a number/);
    isArgumentError(caught(() => call("bytes", [1])), "data", 0, /must be a Uint8Array/);
    const detached = new Uint8Array(4);
    structuredClone(detached, { transfer: [detached.buffer] });
    const detachedError = caught(() => call("bytes", detached));
    isArgumentError(detachedError, "data", 0, /attached buffer/);
    assert.ok(detachedError.cause instanceof TypeError);
    isArgumentError(caught(() => call("exprHash", { kind: "other" })), "expr", 0, /unsupported Lean.Expr kind/);
    isArgumentError(caught(() => runtime.callWith(
      { argumentRepresentation: "json-safe-v1" }, "ErrorClasses.add", "01", "2")), "left", 0, /canonical/);
    const unnamed = caught(() => call("unnamed", -1));
    isArgumentError(unnamed, runtime.interfaceManifest.exports
      .find(entry => entry.entry === "ErrorClasses.unnamed").args[0].name, 0, /non-negative/);
    let callbackError;
    runHost = callback => { callbackError = caught(() => callback("x")); return 0; };
    call("callback", 7);
    isArgumentError(callbackError, null, 0, /callback argument 1/);

    // A host binding with a bad result is not the caller's mistake, even when
    // the call runs inside the conversion of another call's argument.
    readHost = () => "1";
    const hostError = caught(() => call("readHost"));
    assert.ok(hostError instanceof TypeError && !(hostError instanceof LeanArgumentError));
    assert.equal(hostError.name, "TypeError");
    assert.match(hostError.message, /test\.read result must be a number/);
    let nested;
    const getter = {
      get x() { try { return call("readHost"); } catch (error) { nested = error; throw error; } },
      weight: 0,
    };
    const outer = caught(() => call("total", [getter]));
    assert.equal(outer, nested);
    assert.ok(!(outer instanceof LeanArgumentError));
    // A getter's own error, including one from another call, passes through.
    const own = new Error("getter");
    assert.equal(caught(() => call("total", [{ get x() { throw own; }, weight: 0 }])), own);
    isArgumentError(caught(() => call("total", [{ get x() { return call("add", 1, -1); }, weight: 0 }])),
      "right", 1, /ErrorClasses\.add argument right/);

    // None of these retires the runtime.
    assert.equal(runtime.failure, null);
    assert.equal(call("add", 1, 2), 3n);
  } finally {
    runtime.dispose();
  }
  assert.ok(!(caught(() => call("add", 1, 2)) instanceof LeanError), "a disposed runtime is not a Lean error");
} finally {
  await rm(temp, { recursive: true, force: true });
}
console.log("error-classes ok");
