import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  appendExperimentLedger,
  ensureFreshOutDir,
  writeCompareBundle,
} from "../slices/lib/lean-profile-interop.mjs";
import { loadWasmFunctionSidecar, summarizeV8CpuProfile } from "../slices/lib/profile-cpu.mjs";
import { parsePerfReportStdio } from "../slices/lib/profile-native.mjs";
import {
  fitScalingExponent,
  summarizePairedComparison,
  summarizeSamplesMs,
  throughputMiBps,
} from "../slices/lib/stats.mjs";
import { parseBackendSpec } from "../slices/lean-zip/backends/index.mjs";

test("stats: summarizePairedComparison uses positive savings = faster and flags noise inconclusive", () => {
  const faster = summarizePairedComparison(
    [100e6, 102e6, 98e6, 101e6],
    [50e6, 51e6, 49e6, 50e6],
  );
  assert.equal(faster.verdict, "faster");
  assert.equal(faster.positivePasses, 4);
  assert.ok(faster.median_reduction_pct > 49 && faster.median_reduction_pct < 51);
  assert.ok(faster.speedupRatio > 1.95 && faster.speedupRatio < 2.05);

  const noisy = summarizePairedComparison(
    [100e6, 100e6, 100e6, 100e6],
    [99e6, 101e6, 99.5e6, 100.5e6],
  );
  assert.equal(noisy.verdict, "inconclusive");

  const oddPasses = summarizePairedComparison([100e6, 100e6, 100e6], [50e6, 50e6, 50e6]);
  assert.equal(oddPasses.verdict, "inconclusive");
});

test("stats: fitScalingExponent distinguishes linear O(n) from quadratic O(n^2)", () => {
  const linear = fitScalingExponent([
    { bytes: 1024, medianMs: 1.0 },
    { bytes: 4096, medianMs: 4.0 },
    { bytes: 16384, medianMs: 16.0 },
    { bytes: 65536, medianMs: 64.0 },
  ]);
  assert.equal(linear.exponent, 1);
  assert.equal(linear.rSquared, 1);
  assert.equal(linear.superlinearWarning, false);

  const quadratic = fitScalingExponent([
    { bytes: 1024, medianMs: 1.0 },
    { bytes: 4096, medianMs: 16.0 },
    { bytes: 16384, medianMs: 256.0 },
  ]);
  assert.equal(quadratic.exponent, 2);
  assert.equal(quadratic.superlinearWarning, true);

  const summary = summarizeSamplesMs([10, 12, 11, 13, 14]);
  assert.equal(summary.medianMs, 12);
  assert.equal(throughputMiBps(1024 * 1024, 500), 2);
});

test("profile-cpu: weights samples by timeDeltas and resolves FIR function sidecars", async () => {
  const dir = await mkdtemp(join(tmpdir(), "hillclimb-sidecar-"));
  try {
    const sidecarPath = join(dir, "app.wasm.functions.json");
    await writeFile(
      sidecarPath,
      JSON.stringify({
        functions: [
          { wasmIndex: 42, name: "l_Zip_Native_Deflate_matchLoop", category: "wasm_lean_code" },
          { wasmIndex: 7, name: "fir_dec_once", category: "wasm_rc" },
        ],
      }),
    );
    const sidecar = await loadWasmFunctionSidecar(sidecarPath);
    const fakeProfile = {
      nodes: [
        { id: 1, callFrame: { functionName: "(root)", url: "" }, children: [2, 3, 5] },
        { id: 2, callFrame: { functionName: "wasm-function[42]", url: "wasm://wasm/001" }, children: [4] },
        { id: 3, callFrame: { functionName: "jsCaller", url: "file:///bench.mjs" }, children: [] },
        { id: 4, callFrame: { functionName: "wasm-function[7]", url: "wasm://wasm/001" }, children: [] },
        { id: 5, callFrame: { functionName: "post", url: "node:inspector" }, children: [] },
      ],
      samples: [5, 2, 4, 3],
      timeDeltas: [5000, 700, 200, 100],
    };
    const summary = summarizeV8CpuProfile(fakeProfile, { sidecar });
    assert.equal(summary.profilerHandshakeSamples, 1);
    assert.equal(summary.profilerHandshakeUs, 5000);
    assert.equal(summary.totalUs, 1000);
    assert.equal(summary.wasmSelfSamples, 2);
    assert.equal(summary.wasmSelfPct, 90);
    assert.equal(summary.quality, "low-wasm-self-sample-count");
    assert.equal(summary.topSelf[0].name, "l_Zip_Native_Deflate_matchLoop");
    assert.equal(summary.topSelf[0].pct, 70);
    assert.equal(summary.topSelf[1].name, "fir_dec_once");
    assert.equal(summary.topSelf[1].bucket, "wasm_rc");

    assert.throws(() =>
      summarizeV8CpuProfile({ nodes: [], samples: [1], timeDeltas: [] }),
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("profile-native: parses perf report --stdio --no-children lines", () => {
  const sample = `
# Overhead  Command  Shared Object  Symbol
# ........  .......  .............  ......
    38.42%  leanZip  leanZipSlice   [.] l_Zip_Native_Deflate_findMatch
    14.10%  leanZip  leanZipSlice   [.] bytearray_uget_uint64_le
     6.50%  leanZip  libc.so.6      [.] memcpy
`;
  const frames = parsePerfReportStdio(sample);
  assert.equal(frames.length, 3);
  assert.equal(frames[0].name, "l_Zip_Native_Deflate_findMatch");
  assert.equal(frames[0].pct, 38.42);
});

test("lean-profile-interop: refuses overwrite and writes lean-profile-review-alpha bundle + ledger", async () => {
  const dir = await mkdtemp(join(tmpdir(), "hillclimb-interop-"));
  try {
    const outDir = join(dir, "cmp-01");
    await writeCompareBundle(outDir, {
      createdAt: "2026-12-24T00:00:00.000Z",
      slice: "lean-zip",
      caseInfo: {
        id: "structured-16k@L6",
        bytes: 16384,
        level: 6,
        inputSha256: "aaaaaaaaaaaaaaaa",
        expectedOutputSha256: "bbbbbbbbbbbbbbbb",
      },
      schedule: { order: "AB/BA", passes: 2, warmup: 1, repeatsPerPass: 3 },
      host: { hostname: "test", platform: "linux-x64", nodeVersion: "v24.0.0" },
      baseline: {
        backend: "vir-fallback",
        label: "vir-fallback",
        kind: "vir-wasm32-wasip1",
        identitySha256: "b111111111111111",
      },
      candidate: {
        backend: "vir-client-native",
        label: "vir-client-native",
        kind: "vir-wasm32-wasip1",
        identitySha256: "c111111111111111",
      },
      summary: {
        median_reduction_pct: 50,
        speedupRatio: 2,
        verdict: "faster",
        reason: "candidate beat baseline in all 2/2 balanced passes",
      },
      runs: [
        {
          sequence: 1,
          phase: "measured",
          pass: 1,
          slot: "first",
          label: "baseline",
          backend: "vir-fallback",
          elapsed_ns: 2000,
          status: "ok",
          validated: true,
          output_sha256: "bbbbbbbbbbbbbbbb",
        },
        {
          sequence: 2,
          phase: "measured",
          pass: 1,
          slot: "second",
          label: "candidate",
          backend: "vir-client-native",
          elapsed_ns: 1000,
          status: "ok",
          validated: true,
          output_sha256: "bbbbbbbbbbbbbbbb",
        },
      ],
    });
    await assert.rejects(() => ensureFreshOutDir(outDir));
    const idCheck = JSON.parse(await readFile(join(outDir, "identity-check.json"), "utf8"));
    assert.equal(idCheck.all_outputs_validated, true);

    const reviewManifest = JSON.parse(await readFile(join(outDir, "review-input.json"), "utf8"));
    assert.equal(reviewManifest.schema, "lean-profile-review-alpha");
    assert.equal(reviewManifest.datasets.length, 1);
    assert.deepEqual(reviewManifest.datasets[0].configurations, ["vir-fallback", "vir-client-native"]);

    const obsRows = (await readFile(join(outDir, "observations.jsonl"), "utf8"))
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    assert.equal(obsRows.length, 2);
    for (const row of obsRows) {
      assert.equal(typeof row.elapsed_ns, "number");
      assert.equal(row.wall_s, undefined);
      assert.equal(row.outcome, "completed");
      assert.equal(row.exit_status, 0);
      assert.equal(row.included, true);
      assert.equal(row.exclude_reason, "");
    }

    const ledger = join(dir, "ledger.jsonl");
    await appendExperimentLedger(ledger, {
      id: "exp-1",
      status: "accepted",
      hypothesis: "test",
      representative_workload: {},
      baseline: {},
      candidate: {},
      inputs: [],
      measurement: {},
      endpoint: {},
      results: {},
      correctness: [],
      decision: "accepted",
    });
    const lines = (await readFile(ledger, "utf8")).trim().split("\n");
    assert.equal(lines.length, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("lean-zip backends: parseBackendSpec supports default and override paths", () => {
  assert.deepEqual(parseBackendSpec("fir-native"), {
    kind: "fir-native",
    overridePath: null,
    label: "fir-native",
  });
  const override = parseBackendSpec("vir-fallback:/tmp/custom.wasm");
  assert.equal(override.kind, "vir-fallback");
  assert.equal(override.overridePath, "/tmp/custom.wasm");
  assert.throws(() => parseBackendSpec("unknown-backend"));
});
