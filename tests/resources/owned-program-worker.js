/*
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
*/

import { prepareRuntime, createVirImports } from "../../web/src/vir-runtime.js";

async function run({ wasmBytes, runtimeManifest, expectedRuntimeContentId, irPackageSet }) {
  const instances = [];
  const pending = new AbortController(); // Worker-local, never cloned from the page.
  const prepared = await prepareRuntime({
    wasmBytes, runtimeManifest, expectedRuntimeContentId, signal: pending.signal,
    imports(module, hostState) {
      instances.push({ module, hostState });
      return createVirImports(module, {}, hostState);
    },
  });
  const preparedWithoutInstance = instances.length === 0;
  const score = "Vir.Resources.Test.prettyScore";
  const options = {
    irPackageSet,
    expectedExports: {
      [score]: {
        args: [],
        result: { native: { type: { tag: "nat" } }, value: { tag: "bigint" } },
        effect: "pure",
      },
    },
    signal: pending.signal,
  };
  let first, second;
  try {
    first = await prepared.createProgram(options);
    second = await prepared.createProgram(options);
    pending.abort("after program handoff");
    const values = [first.call(score) === 6093n, second.call(score) === 6093n];
    const sameModule = instances[0].module === instances[1].module;
    const separateMemories = instances[0].hostState.exports.memory !==
      instances[1].hostState.exports.memory;
    first.dispose(); first.dispose();
    let disposedCallRejected = false;
    try { first.call(score); }
    catch (error) { disposedCallRejected = /disposed/.test(error.message); }
    const peerActive = second.status === "active";
    values.push(second.call(score) === 6093n);
    second.dispose();
    return {
      preparedWithoutInstance, sameModule, separateMemories, values,
      disposedCallRejected, peerActive,
      bothDisposed: first.status === "disposed" && second.status === "disposed",
      hostReferencesCleared: instances.every(({ hostState }) => hostState.runtime === null),
    };
  } finally {
    first?.dispose(); second?.dispose();
  }
}

async function runShared(prepared) {
  const { createProgram } = await import(new URL("runtime/runtime.js", self.location.href).href);
  globalThis.fetch = () => { throw new Error("prepared worker fetched"); };
  crypto.subtle.digest = () => { throw new Error("prepared worker hashed"); };
  WebAssembly.compile = () => { throw new Error("prepared worker compiled Wasm"); };
  WebAssembly.compileStreaming = WebAssembly.compile;
  const program = await createProgram({ prepared });
  let value;
  try { value = program.call("Vir.Resources.Test.prettyScore") === 6093n; }
  finally { program.dispose(); }
  return { value, status: program.status };
}

async function runPreparedRuntime(data) {
  const { preparedRuntime, expectedRuntimeContentId, irPackageSet } = data;
  const { prepareRuntime: prepareShared } = await import(
    new URL("sdk/vir-runtime.js", self.location.href).href
  );
  globalThis.fetch = () => { throw new Error("prepared runtime worker fetched"); };
  crypto.subtle.digest = () => { throw new Error("prepared runtime worker hashed"); };
  WebAssembly.compile = () => { throw new Error("prepared runtime worker compiled Wasm"); };
  WebAssembly.compileStreaming = WebAssembly.compile;
  const instances = [];
  const prepared = await prepareShared({
    preparedRuntime,
    expectedRuntimeContentId,
    imports: (module, hostState) => {
      instances.push({ module, hostState });
      return createVirImports(module, {}, hostState);
    },
  });
  const options = {
    irPackageSet,
    expectedExports: {
      "Vir.Resources.Test.prettyScore": {
        args: [],
        result: { native: { type: { tag: "nat" } }, value: { tag: "bigint" } },
        effect: "pure",
      },
    },
  };
  let first, second;
  try {
    first = await prepared.createProgram(options);
    second = await prepared.createProgram(options);
    const values = [
      first.call("Vir.Resources.Test.prettyScore") === 6093n,
      second.call("Vir.Resources.Test.prettyScore") === 6093n,
    ];
    const sameModule = instances[0].module === instances[1].module;
    const separateMemories = instances[0].hostState.exports.memory !==
      instances[1].hostState.exports.memory;
    first.dispose();
    const peerActive = second.status === "active";
    values.push(second.call("Vir.Resources.Test.prettyScore") === 6093n);
    second.dispose();
    return {
      values, sameModule, separateMemories, peerActive,
      bothDisposed: first.status === "disposed" && second.status === "disposed",
      receivedWasmBytes: Object.hasOwn(data, "wasmBytes"),
    };
  } finally {
    first?.dispose(); second?.dispose();
  }
}

self.onmessage = async ({ data }) => {
  try {
    const result = await (data.preparedRuntime
      ? runPreparedRuntime(data)
      : data.prepared ? runShared(data.prepared) : run(data));
    self.postMessage({ ok: true, result });
  } catch (error) {
    self.postMessage({
      ok: false,
      error: { message: error.message, phase: error.phase, cause: error.cause?.message, stack: error.stack },
    });
  }
};
