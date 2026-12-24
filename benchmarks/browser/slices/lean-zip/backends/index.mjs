import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath, pathToFileURL } from "node:url";

import { loadEmscriptenLeanZipPackage } from "../emscripten/adapter.mjs";

const sliceDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const KNOWN_BACKENDS = Object.freeze([
  "native",
  "vir-fallback",
  "vir-client-native",
  "fir-native",
  "emscripten",
]);

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function sha256Json(obj) {
  return sha256(Buffer.from(JSON.stringify(obj), "utf8"));
}

/**
 * Parse a backend spec of the form `<backend>` or `<backend>:<overridePath>`.
 */
export function parseBackendSpec(spec) {
  const idx = spec.indexOf(":");
  if (idx === -1) {
    if (!KNOWN_BACKENDS.includes(spec)) {
      throw new Error(`unknown backend "${spec}"; expected one of ${KNOWN_BACKENDS.join(", ")}`);
    }
    return { kind: spec, overridePath: null, label: spec };
  }
  const kind = spec.slice(0, idx);
  const overridePath = spec.slice(idx + 1);
  if (!KNOWN_BACKENDS.includes(kind)) {
    throw new Error(`unknown backend "${kind}" in "${spec}"`);
  }
  if (!overridePath) {
    throw new Error(`empty override path in backend spec "${spec}"`);
  }
  return { kind, overridePath: resolve(overridePath), label: spec };
}

async function createNativeBackend(spec, cfg) {
  const binPath = resolve(
    spec.overridePath ??
      cfg.nativeBin ??
      join(cfg.projectDir ?? "", ".lake/build/bin/leanZipSliceBench"),
  );
  if (!existsSync(binPath)) {
    throw new Error(
      `native bench binary not found at ${binPath} (build leanZipSliceBench or pass --native-bin PATH)`,
    );
  }
  const binBytes = await readFile(binPath);
  const binSha256 = sha256(binBytes);
  const scratchDir = await mkdtemp(join(tmpdir(), "hillclimb-native-"));
  const identity = {
    backend: "native",
    label: spec.label,
    kind: "native-lean-c",
    binaryPath: binPath,
    binarySha256: binSha256,
    binaryBytes: binBytes.length,
  };
  identity.identitySha256 = sha256Json(identity);

  let callSeq = 0;
  return {
    id: "native",
    label: spec.label,
    kind: "native",
    identity,
    profileMode: "native",
    async runOnce(inputBytes, level) {
      callSeq += 1;
      const inFile = join(scratchDir, `in-${callSeq}.bin`);
      const outFile = join(scratchDir, `out-${callSeq}.raw`);
      await writeFile(inFile, inputBytes);
      const stdout = execFileSync(
        binPath,
        ["--input", inFile, "--level", String(level), "--out-bytes", outFile, "--warmup", "0", "--repeats", "1"],
        { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
      ).trim();
      const parsed = JSON.parse(stdout);
      const outputBytes = new Uint8Array(await readFile(outFile));
      return {
        bytes: outputBytes,
        elapsedNs: Number(parsed.samplesNs[0]),
      };
    },
    async runSteady(inputBytes, level, { warmup = 2, repeats = 5 } = {}) {
      callSeq += 1;
      const inFile = join(scratchDir, `steady-in-${callSeq}.bin`);
      const outFile = join(scratchDir, `steady-out-${callSeq}.raw`);
      await writeFile(inFile, inputBytes);
      const stdout = execFileSync(
        binPath,
        [
          "--input",
          inFile,
          "--level",
          String(level),
          "--out-bytes",
          outFile,
          "--warmup",
          String(warmup),
          "--repeats",
          String(repeats),
        ],
        { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
      ).trim();
      const parsed = JSON.parse(stdout);
      const outputBytes = new Uint8Array(await readFile(outFile));
      return {
        bytes: outputBytes,
        samplesNs: parsed.samplesNs.map(Number),
      };
    },
    async prepareNativeProfileCommand(inputBytes, level, { warmup = 2, repeats = 100, outBytesPath } = {}) {
      callSeq += 1;
      const inFile = join(scratchDir, `profile-in-${callSeq}.bin`);
      await writeFile(inFile, inputBytes);
      const args = [
        "--input",
        inFile,
        "--level",
        String(level),
        "--warmup",
        String(warmup),
        "--repeats",
        String(repeats),
        "--steady-only",
      ];
      if (outBytesPath) {
        args.push("--out-bytes", outBytesPath);
      }
      return { command: binPath, args, cwd: scratchDir };
    },
    async dispose() {
      await rm(scratchDir, { recursive: true, force: true });
    },
  };
}

async function createVirBackend(spec, cfg, { forProfile = false } = {}) {
  const isClientNative = spec.kind === "vir-client-native";
  const virRoot = resolve(cfg.virRoot);
  const defaultWasm = isClientNative
    ? forProfile && cfg.virClientNativeDevWasm
      ? cfg.virClientNativeDevWasm
      : cfg.virClientNativeWasm
    : forProfile
      ? cfg.virDevWasm ?? join(virRoot, "web/public/vir-upstream.dev.wasm")
      : cfg.virWasm ?? join(virRoot, "web/public/vir-upstream.wasm");

  const wasmPath = resolve(spec.overridePath ?? defaultWasm ?? "");
  const irpkgPath = resolve(
    isClientNative ? cfg.virClientNativeIrpkg ?? "" : cfg.virFallbackIrpkg ?? "",
  );
  if (!wasmPath || !existsSync(wasmPath)) {
    throw new Error(`${spec.kind}: Wasm binary not found at ${wasmPath}`);
  }
  if (!irpkgPath || !existsSync(irpkgPath)) {
    throw new Error(`${spec.kind}: .irpkg not found at ${irpkgPath}`);
  }

  const slice = JSON.parse(await readFile(join(sliceDir, "slice.json"), "utf8"));
  const exportName = isClientNative
    ? slice.entry.virClientNativeExport
    : slice.entry.virExport;

  const { createVirRuntime } = await import(
    pathToFileURL(join(virRoot, "web/src/vir-runtime-node.js")).href
  );
  const [wasmBytes, irpkgBytes] = await Promise.all([
    readFile(wasmPath),
    readFile(irpkgPath),
  ]);
  const t0 = performance.now();
  const runtime = await createVirRuntime({ wasmBytes, irPackageSet: [irpkgBytes] });
  const prepareMs = performance.now() - t0;
  assert.notEqual(runtime.findManifestEntry(exportName), null, `${spec.kind}: missing export ${exportName}`);

  const identity = {
    backend: spec.kind,
    label: spec.label,
    kind: "vir-wasm32-wasip1",
    exportName,
    wasmPath,
    wasmSha256: sha256(wasmBytes),
    wasmBytes: wasmBytes.length,
    irpkgPath,
    irpkgSha256: sha256(irpkgBytes),
    irpkgBytes: irpkgBytes.length,
    forProfile,
  };
  identity.identitySha256 = sha256Json(identity);

  return {
    id: spec.kind,
    label: spec.label,
    kind: "wasm",
    profileMode: "v8-cpu",
    sidecarPath: null,
    prepareMs,
    identity,
    async runOnce(inputBytes, level) {
      const start = process.hrtime.bigint();
      const out = runtime.call(exportName, inputBytes, level);
      const elapsedNs = Number(process.hrtime.bigint() - start);
      assert.ok(out instanceof Uint8Array, `${spec.kind}: expected Uint8Array`);
      return { bytes: out, elapsedNs };
    },
    async runSteady(inputBytes, level, { warmup = 2, repeats = 5 } = {}) {
      let lastOut = null;
      for (let w = 0; w < warmup; w += 1) {
        lastOut = runtime.call(exportName, inputBytes, level);
      }
      const samplesNs = [];
      for (let r = 0; r < repeats; r += 1) {
        const start = process.hrtime.bigint();
        lastOut = runtime.call(exportName, inputBytes, level);
        samplesNs.push(Number(process.hrtime.bigint() - start));
      }
      if (!lastOut) lastOut = runtime.call(exportName, inputBytes, level);
      return { bytes: lastOut, samplesNs };
    },
    async dispose() {
      runtime.dispose();
    },
  };
}

async function createFirNativeBackend(spec, cfg) {
  const pkgDir = resolve(spec.overridePath ?? cfg.firPackage ?? "");
  if (!pkgDir || !existsSync(pkgDir)) {
    throw new Error(
      `fir-native: package directory not found at "${pkgDir}" (pass --fir-package DIR)`,
    );
  }
  const wasmPath = join(pkgDir, "lean-zip-raw.wasm");
  const descPath = join(pkgDir, "lean-zip-raw.wasm.json");
  const sidecarPath = join(pkgDir, "lean-zip-raw.wasm.functions.json");
  const rawAdapterPath = join(pkgDir, "lean-zip-raw-browser-adapter.mjs");
  const byteArrayAdapterPath = join(pkgDir, "lean-zip-byte-array-browser-adapter.mjs");
  for (const p of [wasmPath, descPath]) {
    if (!existsSync(p)) throw new Error(`fir-native: missing required file ${p}`);
  }
  const useRawAdapter = existsSync(rawAdapterPath);
  const adapterPath = useRawAdapter ? rawAdapterPath : byteArrayAdapterPath;
  if (!existsSync(adapterPath)) {
    throw new Error(
      `fir-native: missing adapter (expected ${rawAdapterPath} or ${byteArrayAdapterPath})`,
    );
  }

  const [wasmBytes, descRaw, adapterMod] = await Promise.all([
    readFile(wasmPath),
    readFile(descPath, "utf8"),
    import(pathToFileURL(adapterPath).href),
  ]);
  const descriptor = JSON.parse(descRaw);
  const t0 = performance.now();
  let adapter;
  let invoke;
  if (useRawAdapter) {
    adapter = await adapterMod.createLeanZipRawAdapter({ bytes: wasmBytes, descriptor });
    invoke = (inputBytes, level) => adapter.compressRaw(inputBytes, level);
  } else {
    adapter = await adapterMod.createLeanZipByteArrayAdapter({
      entry: descriptor.entry,
      bytes: wasmBytes,
      descriptor,
      parameterKinds: descriptor.params,
      allowPersistentCheckpointGrowth: true,
      reservedMemoryBytes: descriptor.externalRuntime?.reservedMemoryBytes ?? null,
    });
    invoke = (inputBytes, level) => adapter.compress(inputBytes, [level]);
  }
  const prepareMs = performance.now() - t0;

  const hasSidecar = existsSync(sidecarPath);
  const identity = {
    backend: "fir-native",
    label: spec.label,
    kind: "fir-resident-wasm",
    entry: descriptor.entry,
    packageDir: pkgDir,
    wasmPath,
    wasmSha256: sha256(wasmBytes),
    wasmBytes: wasmBytes.length,
    descriptorSha256: sha256(Buffer.from(descRaw, "utf8")),
    sidecarPath: hasSidecar ? sidecarPath : null,
  };
  identity.identitySha256 = sha256Json(identity);

  return {
    id: "fir-native",
    label: spec.label,
    kind: "wasm",
    profileMode: "v8-cpu",
    sidecarPath: hasSidecar ? sidecarPath : null,
    prepareMs,
    identity,
    async runOnce(inputBytes, level) {
      const start = process.hrtime.bigint();
      const res = invoke(inputBytes, level);
      const elapsedNs = Number(process.hrtime.bigint() - start);
      assert.ok(res.bytes instanceof Uint8Array, "fir-native: expected Uint8Array");
      return { bytes: res.bytes, elapsedNs, memory: res.memory };
    },
    async runSteady(inputBytes, level, { warmup = 2, repeats = 5 } = {}) {
      let lastRes = null;
      for (let w = 0; w < warmup; w += 1) {
        lastRes = invoke(inputBytes, level);
      }
      const samplesNs = [];
      for (let r = 0; r < repeats; r += 1) {
        const start = process.hrtime.bigint();
        lastRes = invoke(inputBytes, level);
        samplesNs.push(Number(process.hrtime.bigint() - start));
      }
      if (!lastRes) lastRes = invoke(inputBytes, level);
      return { bytes: lastRes.bytes, samplesNs, memory: lastRes.memory };
    },
    async dispose() {
      if (typeof adapter.dispose === "function") adapter.dispose();
    },
  };
}

async function createEmscriptenBackend(spec, cfg, { forProfile = false } = {}) {
  const pkgDir = resolve(
    spec.overridePath ??
      (forProfile && cfg.emscriptenProfilePackage
        ? cfg.emscriptenProfilePackage
        : cfg.emscriptenPackage ?? ""),
  );
  if (!pkgDir || !existsSync(pkgDir)) {
    throw new Error(
      `emscripten: package directory not found at "${pkgDir}" (pass --emscripten-package DIR)`,
    );
  }
  const loaded = await loadEmscriptenLeanZipPackage(pkgDir);
  const identity = {
    backend: "emscripten",
    label: spec.label,
    kind: "lean-c-llvm-emscripten",
    packageDir: pkgDir,
    wasmPath: loaded.wasmPath,
    wasmSha256: sha256(loaded.wasmBytes),
    wasmBytes: loaded.wasmBytes.length,
    forProfile,
  };
  identity.identitySha256 = sha256Json(identity);

  return {
    id: "emscripten",
    label: spec.label,
    kind: "wasm",
    profileMode: "v8-cpu",
    sidecarPath: null,
    prepareMs: loaded.prepareMs,
    identity,
    async runOnce(inputBytes, level) {
      const start = process.hrtime.bigint();
      const out = loaded.compressRaw(inputBytes, level);
      const elapsedNs = Number(process.hrtime.bigint() - start);
      return { bytes: out, elapsedNs };
    },
    async runSteady(inputBytes, level, { warmup = 2, repeats = 5 } = {}) {
      let lastOut = null;
      for (let w = 0; w < warmup; w += 1) {
        lastOut = loaded.compressRaw(inputBytes, level);
      }
      const samplesNs = [];
      for (let r = 0; r < repeats; r += 1) {
        const start = process.hrtime.bigint();
        lastOut = loaded.compressRaw(inputBytes, level);
        samplesNs.push(Number(process.hrtime.bigint() - start));
      }
      if (!lastOut) lastOut = loaded.compressRaw(inputBytes, level);
      return { bytes: lastOut, samplesNs };
    },
    async dispose() {
      loaded.dispose();
    },
  };
}

export async function openLeanZipBackend(specString, cfg, opts = {}) {
  const spec = parseBackendSpec(specString);
  switch (spec.kind) {
    case "native":
      return createNativeBackend(spec, cfg);
    case "vir-fallback":
    case "vir-client-native":
      return createVirBackend(spec, cfg, opts);
    case "fir-native":
      return createFirNativeBackend(spec, cfg);
    case "emscripten":
      return createEmscriptenBackend(spec, cfg, opts);
    default:
      throw new Error(`unhandled backend kind: ${spec.kind}`);
  }
}
