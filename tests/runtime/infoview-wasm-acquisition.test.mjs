/* Copyright (c) 2026 Lean FRO LLC. All rights reserved. */
import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

import { descriptorContentId, sha256Hex } from "../../web/src/resources/descriptor.js";
import { VIR_COMPATIBILITY_VERSION } from "../../web/src/runtime/versions.js";

// Bundle web/app/vir-infoview-widget.js with minimal browser-host stubs for
// React and @leanprover/infoview while keeping the real resource verification,
// prepareRuntime, and acquisition code intact.
const bundled = await build({
  entryPoints: [new URL("../../web/app/vir-infoview-widget.js", import.meta.url).pathname],
  write: false,
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  plugins: [{
    name: "infoview-wasm-acquisition-stubs",
    setup(builder) {
      const stubs = {
        react: `export const createElement = () => null;
          export class Component {}
          export const useRef = () => ({ current: null });
          export const useState = (v) => [v, () => {}];
          export const useLayoutEffect = () => {};
          export const useEffect = () => {};
          export const useSyncExternalStore = () => null;`,
        "@leanprover/infoview": `export const DocumentPosition = {}, EditorContext = {}, InteractiveCode = {},
          TaggedText_stripTags = {}, useClientNotificationEffect = () => {},
          useServerNotificationEffect = () => {}, useEvent = () => {}, useRpcSession = () => null;`,
        "../src/vir-host-bindings.js": `export function createBrowserHostBindings() { return {}; }`,
        "../src/vir-react-host-bindings.js": `export function createBrowserReactHostBindings() { return {}; }`,
      };
      builder.onResolve({ filter: /^(react|@leanprover\/infoview|\.\.\/src\/vir-(host-bindings|react-host-bindings)\.js)$/ }, ({ path }) =>
        ({ path, namespace: "stub" }));
      builder.onLoad({ filter: /.*/, namespace: "stub" }, ({ path }) =>
        ({ contents: stubs[path] }));
    },
  }],
});

const mod = await import(
  `data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString("base64")}`
);
const { acquireRuntimeWasm, loadWasmModule, prepareRuntime } = mod;

function wasmReturning(value) {
  return Uint8Array.of(
    0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 127, 3, 2, 1, 0,
    7, 5, 1, 1, 102, 0, 0, 10, 6, 1, 4, 0, 65, value, 11,
  );
}

async function makeEmbeddedReply(wasmBytes, { logicalId = "runtime-test", leanRevision = "rev-test" } = {}) {
  const wasmSha256 = await sha256Hex(wasmBytes);
  const runtimeJs = new TextEncoder().encode("export default {};");
  const runtimeJsSha = await sha256Hex(runtimeJs);
  const descriptor = {
    schemaVersion: 2,
    logicalId,
    kind: "runtime",
    compatibility: {
      leanRevision,
      virVersion: VIR_COMPATIBILITY_VERSION,
    },
    files: [
      {
        path: "vir-runtime.js",
        mediaType: "text/javascript",
        byteLength: runtimeJs.byteLength,
        sha256: runtimeJsSha,
      },
      {
        path: "vir-upstream.wasm",
        mediaType: "application/wasm",
        byteLength: wasmBytes.byteLength,
        sha256: wasmSha256,
      },
    ],
    fileEntries: [
      { role: "runtimeModule", path: "vir-runtime.js" },
      { role: "wasm", path: "vir-upstream.wasm" },
    ],
  };
  const contentId = await descriptorContentId(descriptor);
  return {
    contentId,
    descriptor,
    wasmBase64: Buffer.from(wasmBytes).toString("base64"),
    wasmBytes,
    wasmSha256,
  };
}

test("acquireRuntimeWasm validates options fail-closed", async () => {
  const session = { async call() { throw new Error("should not call"); } };
  const validId = "a".repeat(64);

  for (const bad of [undefined, null, [], "x", 42]) {
    await assert.rejects(acquireRuntimeWasm(bad), TypeError);
  }
  await assert.rejects(
    acquireRuntimeWasm({ rpcSession: session, expectedContentId: validId }),
    TypeError,
    "unknown option keys (such as expectedContentId typo) must fail closed",
  );
  for (const badSession of [undefined, null, {}, { call: 123 }]) {
    await assert.rejects(acquireRuntimeWasm({ rpcSession: badSession }), TypeError);
  }
  for (const badPath of [null, false, 123, {}]) {
    await assert.rejects(
      acquireRuntimeWasm({ rpcSession: session, wasmPath: badPath }),
      /wasmPath must be a string/,
    );
  }
  for (const badId of ["", "abc", "A".repeat(64), "z".repeat(64), 123, null]) {
    await assert.rejects(
      acquireRuntimeWasm({ rpcSession: session, expectedRuntimeContentId: badId }),
      TypeError,
    );
  }
  await assert.rejects(
    acquireRuntimeWasm({
      rpcSession: session,
      wasmPath: "web/public/vir-upstream.wasm",
      expectedRuntimeContentId: validId,
    }),
    /cannot combine expectedRuntimeContentId with explicit wasmPath/,
  );
  await assert.rejects(
    acquireRuntimeWasm({ rpcSession: session, signal: {} }),
    /AbortSignal/,
  );
});

test("acquireRuntimeWasm embedded default verifies, deduplicates, isolates buffers, and feeds prepareRuntime", async () => {
  const pack = await makeEmbeddedReply(wasmReturning(7));
  let calls = 0;
  const gate = Promise.withResolvers();
  const rpcSession = {
    async call(method, params) {
      assert.equal(method, "Lean.Vir.Infoview.readRuntime");
      assert.deepEqual(params, {});
      calls += 1;
      return gate.promise;
    },
  };

  // Concurrent pinned + unpinned + shell loadWasmModule share one in-flight RPC.
  const pending = Promise.all([
    acquireRuntimeWasm({ rpcSession, expectedRuntimeContentId: pack.contentId }),
    acquireRuntimeWasm({ rpcSession, wasmPath: "" }),
    loadWasmModule(rpcSession),
  ]);
  gate.resolve({
    contentId: pack.contentId,
    descriptor: pack.descriptor,
    wasmBase64: pack.wasmBase64,
  });
  const [first, second, compiled] = await pending;
  assert.equal(calls, 1, "concurrent embedded consumers share one readRuntime RPC");

  assert.equal(first.source, "runtime");
  assert.equal(first.wasmPath, null);
  assert.equal(first.contentId, pack.contentId);
  assert.equal(first.wasmSha256, pack.wasmSha256);
  assert.deepEqual(first.compatibility, pack.descriptor.compatibility);
  assert.deepEqual(first.wasmBytes, pack.wasmBytes);
  assert.equal(first.wasmBytes.byteOffset, 0);
  assert.equal(first.wasmBytes.buffer.byteLength, first.wasmBytes.byteLength);
  assert.ok(compiled instanceof WebAssembly.Module);
  assert.equal(new WebAssembly.Instance(compiled).exports.f(), 7);

  // Mutating returned bytes and manifest cannot corrupt peers or the session cache.
  first.wasmBytes[0] ^= 0xff;
  first.runtimeManifest.descriptor.logicalId = "mutated";
  assert.deepEqual(second.wasmBytes, pack.wasmBytes);
  assert.equal(second.runtimeManifest.descriptor.logicalId, pack.descriptor.logicalId);

  // Sequential pinned call on the same session (including wasmPath: "") reuses the verified pack.
  const cached = await acquireRuntimeWasm({
    rpcSession,
    wasmPath: "",
    expectedRuntimeContentId: pack.contentId,
  });
  assert.equal(calls, 1, "pinned repeat on same session avoids repeated readRuntime RPC");
  assert.deepEqual(cached.wasmBytes, pack.wasmBytes);
  assert.notEqual(cached.wasmBytes.buffer, second.wasmBytes.buffer);
  assert.equal(cached.runtimeManifest.descriptor.logicalId, pack.descriptor.logicalId);

  // Returned fields feed prepareRuntime directly (including share() for workers).
  const prepared = await prepareRuntime({
    wasmBytes: cached.wasmBytes,
    runtimeManifest: cached.runtimeManifest,
    expectedRuntimeContentId: pack.contentId,
  });
  const shared = prepared.share();
  assert.equal(shared.runtimeContentId, pack.contentId);
  assert.ok(shared.module instanceof WebAssembly.Module);
  assert.equal(new WebAssembly.Instance(shared.module).exports.f(), 7);
});

test("acquireRuntimeWasm handles same-session content ID changes cleanly", async () => {
  const pack1 = await makeEmbeddedReply(wasmReturning(11), { logicalId: "rt-1", leanRevision: "rev-1" });
  const pack2 = await makeEmbeddedReply(wasmReturning(22), { logicalId: "rt-2", leanRevision: "rev-2" });
  assert.notEqual(pack1.contentId, pack2.contentId);

  let active = pack1;
  let calls = 0;
  const rpcSession = {
    async call(method) {
      assert.equal(method, "Lean.Vir.Infoview.readRuntime");
      calls += 1;
      return {
        contentId: active.contentId,
        descriptor: active.descriptor,
        wasmBase64: active.wasmBase64,
      };
    },
  };

  const first = await acquireRuntimeWasm({ rpcSession, expectedRuntimeContentId: pack1.contentId });
  assert.equal(first.contentId, pack1.contentId);
  assert.equal(calls, 1);

  // Same content ID on same session hits cache.
  const firstAgain = await acquireRuntimeWasm({ rpcSession, expectedRuntimeContentId: pack1.contentId });
  assert.equal(firstAgain.contentId, pack1.contentId);
  assert.equal(calls, 1);

  // Server switches to pack2 on the same session.
  active = pack2;

  // Unpinned read must NOT serve stale pack1; it observes pack2 and updates session state.
  const unpinned = await acquireRuntimeWasm({ rpcSession });
  assert.equal(unpinned.contentId, pack2.contentId);
  assert.deepEqual(unpinned.wasmBytes, pack2.wasmBytes);
  assert.equal(calls, 2);

  // Pinned read for pack2 now reuses verified pack2 without another RPC.
  const pinned2 = await acquireRuntimeWasm({ rpcSession, expectedRuntimeContentId: pack2.contentId });
  assert.equal(pinned2.contentId, pack2.contentId);
  assert.equal(calls, 2);

  // Requesting the old pack1 now misses cache, queries server, and rejects with mismatch.
  await assert.rejects(
    acquireRuntimeWasm({ rpcSession, expectedRuntimeContentId: pack1.contentId }),
    new RegExp(`content ID mismatch: expected ${pack1.contentId}, got ${pack2.contentId}`),
  );
  assert.equal(calls, 3);

  // Even after a mismatch rejection for pack1, verified pack2 remains cached for pack2 callers,
  // while another pack1 caller misses and re-queries.
  const stillPack2 = await acquireRuntimeWasm({ rpcSession, expectedRuntimeContentId: pack2.contentId });
  assert.equal(stillPack2.contentId, pack2.contentId);
  assert.equal(calls, 3);

  // Switching directly from cached pack2 to a pinned request for pack1 after server switches back.
  active = pack1;
  const backTo1 = await acquireRuntimeWasm({ rpcSession, expectedRuntimeContentId: pack1.contentId });
  assert.equal(backTo1.contentId, pack1.contentId);
  assert.deepEqual(backTo1.wasmBytes, pack1.wasmBytes);
  assert.equal(calls, 4);

  // A readAsset error must NOT evict the embedded cache, whereas a readRuntime error MUST evict it.
  let failEmbedded = false;
  let postSuccessCalls = 0;
  const evictSession = {
    async call(method, params) {
      if (method === "Lean.Vir.Infoview.readAsset") {
        throw new Error(`asset failed: ${params.path}`);
      }
      postSuccessCalls += 1;
      if (failEmbedded) throw new Error("session reset");
      return {
        contentId: pack1.contentId,
        descriptor: pack1.descriptor,
        wasmBase64: pack1.wasmBase64,
      };
    },
  };
  await acquireRuntimeWasm({ rpcSession: evictSession, expectedRuntimeContentId: pack1.contentId });
  assert.equal(postSuccessCalls, 1);
  await assert.rejects(acquireRuntimeWasm({ rpcSession: evictSession, wasmPath: "broken.wasm" }), /asset failed/);
  await acquireRuntimeWasm({ rpcSession: evictSession, expectedRuntimeContentId: pack1.contentId });
  assert.equal(postSuccessCalls, 1, "readAsset failure must not evict verified embedded cache");
  failEmbedded = true;
  await assert.rejects(acquireRuntimeWasm({ rpcSession: evictSession }), /readRuntime failed/);
  assert.equal(postSuccessCalls, 2);
  await assert.rejects(
    acquireRuntimeWasm({ rpcSession: evictSession, expectedRuntimeContentId: pack1.contentId }),
    /readRuntime failed/,
    "embedded readRuntime failure evicts prior session cache so next pinned call re-queries",
  );
  assert.equal(postSuccessCalls, 3);

  // Concurrent mixed expectations share one RPC: matching peer succeeds, mismatched rejects.
  active = pack2;
  const mixedGate = Promise.withResolvers();
  const mixedSession = {
    async call(method) {
      assert.equal(method, "Lean.Vir.Infoview.readRuntime");
      calls += 1;
      return mixedGate.promise;
    },
  };
  const want1 = acquireRuntimeWasm({ rpcSession: mixedSession, expectedRuntimeContentId: pack1.contentId });
  const want2 = acquireRuntimeWasm({ rpcSession: mixedSession, expectedRuntimeContentId: pack2.contentId });
  mixedGate.resolve({
    contentId: pack2.contentId,
    descriptor: pack2.descriptor,
    wasmBase64: pack2.wasmBase64,
  });
  const [r1, r2] = await Promise.allSettled([want1, want2]);
  assert.equal(calls, 5, "mixed concurrent expectations share one readRuntime RPC");
  assert.equal(r1.status, "rejected");
  assert.match(r1.reason.message, new RegExp(`expected ${pack1.contentId}, got ${pack2.contentId}`));
  assert.equal(r2.status, "fulfilled");
  assert.equal(r2.value.contentId, pack2.contentId);
});

test("acquireRuntimeWasm recovers after corrupt or mismatched replies followed by retry", async () => {
  const pack1 = await makeEmbeddedReply(wasmReturning(31), { logicalId: "rt-good" });
  const pack2 = await makeEmbeddedReply(wasmReturning(32), { logicalId: "rt-other" });
  const damaged = Uint8Array.from(pack1.wasmBytes);
  damaged[damaged.length - 1] ^= 1;

  const replies = [
    () => Promise.reject(new Error("transient RPC error")),
    () => Promise.resolve(null),
    () => Promise.resolve({
      contentId: "0".repeat(64),
      descriptor: pack1.descriptor,
      wasmBase64: pack1.wasmBase64,
    }),
    () => Promise.resolve({
      contentId: pack1.contentId,
      descriptor: pack1.descriptor,
      wasmBase64: Buffer.from(damaged).toString("base64"),
    }),
    () => Promise.resolve({
      contentId: pack2.contentId,
      descriptor: pack2.descriptor,
      wasmBase64: pack2.wasmBase64,
    }),
    () => Promise.resolve({
      contentId: pack1.contentId,
      descriptor: pack1.descriptor,
      wasmBase64: pack1.wasmBase64,
    }),
  ];
  let index = 0;
  const rpcSession = {
    call(method) {
      assert.equal(method, "Lean.Vir.Infoview.readRuntime");
      return replies[index++]();
    },
  };

  await assert.rejects(
    acquireRuntimeWasm({ rpcSession, expectedRuntimeContentId: pack1.contentId }),
    /readRuntime failed/,
  );
  await assert.rejects(
    acquireRuntimeWasm({ rpcSession, expectedRuntimeContentId: pack1.contentId }),
    /readRuntime response must be an object/,
  );
  await assert.rejects(
    acquireRuntimeWasm({ rpcSession, expectedRuntimeContentId: pack1.contentId }),
    /CONTENT_ID_MISMATCH/,
  );
  await assert.rejects(
    acquireRuntimeWasm({ rpcSession, expectedRuntimeContentId: pack1.contentId }),
    /resource integrity mismatch/,
  );
  await assert.rejects(
    acquireRuntimeWasm({ rpcSession, expectedRuntimeContentId: pack1.contentId }),
    /content ID mismatch/,
  );

  // Retry succeeds cleanly once the server supplies the expected valid runtime.
  const ok = await acquireRuntimeWasm({ rpcSession, expectedRuntimeContentId: pack1.contentId });
  assert.equal(ok.contentId, pack1.contentId);
  assert.deepEqual(ok.wasmBytes, pack1.wasmBytes);
  assert.equal(index, replies.length);

  // Different sessions never share verified-runtime cache state.
  const corruptOtherSession = {
    async call() {
      return {
        contentId: pack1.contentId,
        descriptor: pack1.descriptor,
        wasmBase64: Buffer.from(damaged).toString("base64"),
      };
    },
  };
  await assert.rejects(
    acquireRuntimeWasm({ rpcSession: corruptOtherSession, expectedRuntimeContentId: pack1.contentId }),
    /resource integrity mismatch/,
    "cache is scoped per rpcSession and never masks another session's corrupt reply",
  );
});

test("acquireRuntimeWasm supports explicit wasmPath via readAsset with coalescing and retry", async () => {
  const bytesA = wasmReturning(41);
  const bytesB = wasmReturning(42);
  const path = "web/public/vir-upstream.wasm";
  let calls = 0;
  const gate = Promise.withResolvers();
  const rpcSession = {
    async call(method, params) {
      assert.equal(method, "Lean.Vir.Infoview.readAsset");
      assert.deepEqual(params, { path });
      calls += 1;
      if (calls === 1) return { path: "wrong.wasm", dataBase64: Buffer.from(bytesA).toString("base64") };
      if (calls === 2) return gate.promise;
      return { path, dataBase64: Buffer.from(bytesB).toString("base64") };
    },
  };

  await assert.rejects(
    acquireRuntimeWasm({ rpcSession, wasmPath: path }),
    /path mismatch/,
  );
  assert.equal(calls, 1);

  // Concurrent asset calls on the same (rpcSession, wasmPath) coalesce to one RPC.
  const concurrent = Promise.all([
    acquireRuntimeWasm({ rpcSession, wasmPath: path }),
    acquireRuntimeWasm({ rpcSession, wasmPath: path }),
  ]);
  gate.resolve({ path, dataBase64: Buffer.from(bytesA).toString("base64") });
  const [a1, a2] = await concurrent;
  assert.equal(calls, 2);
  assert.equal(a1.source, "asset");
  assert.equal(a1.wasmPath, path);
  assert.equal(a1.contentId, null);
  assert.equal(a1.runtimeManifest, null);
  assert.equal(a1.compatibility, null);
  assert.equal(a1.wasmSha256, await sha256Hex(bytesA));
  assert.deepEqual(a1.wasmBytes, bytesA);
  assert.notEqual(a1.wasmBytes.buffer, a2.wasmBytes.buffer);

  // Sequential explicit-path calls re-read the asset so rebuilds on disk are observed.
  const b = await acquireRuntimeWasm({ rpcSession, wasmPath: path });
  assert.equal(calls, 3);
  assert.deepEqual(b.wasmBytes, bytesB);
  assert.equal(b.wasmSha256, await sha256Hex(bytesB));
});

test("acquireRuntimeWasm cancels one consumer while a peer continues, and aborts RPC only when all cancel", async () => {
  const pack = await makeEmbeddedReply(wasmReturning(55));
  const rpcSignals = [];
  const gates = [];
  const rpcSession = {
    call(method, _params, options) {
      assert.equal(method, "Lean.Vir.Infoview.readRuntime");
      rpcSignals.push(options?.abortSignal);
      const gate = Promise.withResolvers();
      gates.push(gate);
      return gate.promise;
    },
  };

  // Pre-aborted signal rejects immediately without calling RPC.
  const preAborted = new AbortController();
  preAborted.abort("already-stopped");
  await assert.rejects(
    acquireRuntimeWasm({ rpcSession, expectedRuntimeContentId: pack.contentId, signal: preAborted.signal }),
    (error) => error.name === "AbortError" && error.cause === "already-stopped",
  );
  assert.equal(rpcSignals.length, 0);

  // Consumer A cancels while peer Consumer B continues on the same shared flight.
  const acA = new AbortController();
  const acB = new AbortController();
  const reqA = acquireRuntimeWasm({
    rpcSession,
    expectedRuntimeContentId: pack.contentId,
    signal: acA.signal,
  });
  const reqB = acquireRuntimeWasm({
    rpcSession,
    expectedRuntimeContentId: pack.contentId,
    signal: acB.signal,
  });
  assert.equal(rpcSignals.length, 1, "peer consumers share one underlying RPC");

  acA.abort("consumer-a-stopped");
  await assert.rejects(reqA, (error) => error.name === "AbortError" && error.cause === "consumer-a-stopped");
  assert.equal(rpcSignals[0]?.aborted, false, "underlying RPC must stay alive while peer continues");

  gates[0].resolve({
    contentId: pack.contentId,
    descriptor: pack.descriptor,
    wasmBase64: pack.wasmBase64,
  });
  const resultB = await reqB;
  assert.equal(resultB.contentId, pack.contentId);
  assert.deepEqual(resultB.wasmBytes, pack.wasmBytes);

  // Pre-aborted signal still rejects even when the session already has a cached runtime.
  await assert.rejects(
    acquireRuntimeWasm({ rpcSession, expectedRuntimeContentId: pack.contentId, signal: preAborted.signal }),
    (error) => error.name === "AbortError" && error.cause === "already-stopped",
  );

  // When ALL consumers cancel, the underlying RPC abortSignal fires and a fresh retry succeeds.
  const packNext = await makeEmbeddedReply(wasmReturning(56), { logicalId: "rt-after-cancel" });
  const ac1 = new AbortController();
  const ac2 = new AbortController();
  const p1 = acquireRuntimeWasm({
    rpcSession,
    expectedRuntimeContentId: packNext.contentId,
    signal: ac1.signal,
  });
  const p2 = acquireRuntimeWasm({
    rpcSession,
    expectedRuntimeContentId: packNext.contentId,
    signal: ac2.signal,
  });
  assert.equal(rpcSignals.length, 2);
  ac1.abort("first-gone");
  await assert.rejects(p1, (error) => error.name === "AbortError");
  assert.equal(rpcSignals[1]?.aborted, false);
  ac2.abort("second-gone");
  await assert.rejects(p2, (error) => error.name === "AbortError");
  assert.equal(rpcSignals[1]?.aborted, true, "cancelling last consumer aborts shared RPC");

  // Retry starts a brand-new flight immediately, unaffected by the cancelled flight settling late.
  const retry = acquireRuntimeWasm({
    rpcSession,
    expectedRuntimeContentId: packNext.contentId,
  });
  assert.equal(rpcSignals.length, 3);
  gates[1].reject(new Error("late cancelled RPC failure"));
  gates[2].resolve({
    contentId: packNext.contentId,
    descriptor: packNext.descriptor,
    wasmBase64: packNext.wasmBase64,
  });
  const recovered = await retry;
  assert.equal(recovered.contentId, packNext.contentId);
  assert.deepEqual(recovered.wasmBytes, packNext.wasmBytes);

  // Cancelling a flight neither evicts an existing cached pack nor allows a late resolution to overwrite it.
  const acStale = new AbortController();
  const staleUnpinned = acquireRuntimeWasm({ rpcSession, signal: acStale.signal });
  assert.equal(rpcSignals.length, 4);
  acStale.abort("never-mind");
  await assert.rejects(staleUnpinned, (error) => error.name === "AbortError");
  assert.equal(rpcSignals[3]?.aborted, true);
  gates[3].resolve({
    contentId: pack.contentId,
    descriptor: pack.descriptor,
    wasmBase64: pack.wasmBase64,
  });
  await Promise.resolve();
  const stillNext = await acquireRuntimeWasm({
    rpcSession,
    expectedRuntimeContentId: packNext.contentId,
  });
  assert.equal(stillNext.contentId, packNext.contentId);
  assert.equal(rpcSignals.length, 4, "cancelled flight late resolution must not overwrite or evict cached packNext");
});

test("acquireRuntimeWasm explicit wasmPath cancels one peer without cancelling another", async () => {
  const bytes = wasmReturning(61);
  const path = "worker-model.wasm";
  const signals = [];
  const gates = [];
  const rpcSession = {
    call(method, params, options) {
      assert.equal(method, "Lean.Vir.Infoview.readAsset");
      assert.deepEqual(params, { path });
      signals.push(options?.abortSignal);
      const gate = Promise.withResolvers();
      gates.push(gate);
      return gate.promise;
    },
  };

  const ac1 = new AbortController();
  const c1 = acquireRuntimeWasm({ rpcSession, wasmPath: path, signal: ac1.signal });
  const c2 = acquireRuntimeWasm({ rpcSession, wasmPath: path });
  ac1.abort("drop-c1");
  await assert.rejects(c1, (error) => error.name === "AbortError" && error.cause === "drop-c1");
  assert.equal(signals[0]?.aborted, false);
  gates[0].resolve({ path, dataBase64: Buffer.from(bytes).toString("base64") });
  const res = await c2;
  assert.deepEqual(res.wasmBytes, bytes);

  // Cancelling all consumers on explicit wasmPath aborts readAsset's abortSignal.
  const acAll = new AbortController();
  const cAll = acquireRuntimeWasm({ rpcSession, wasmPath: path, signal: acAll.signal });
  acAll.abort("stop-all-asset");
  await assert.rejects(cAll, (error) => error.name === "AbortError" && error.cause === "stop-all-asset");
  assert.equal(signals[1]?.aborted, true);
  gates[1].reject(new Error("aborted asset"));
});
