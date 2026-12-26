import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  canonicalTraceBytes,
  normalizePrettyRequest,
  normalizeTrace,
  normalizeVirTrace,
} from "../vectors.mjs";

const sliceDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const PRETTY_M_BACKENDS = Object.freeze([
  "native",
  "vir",
  "fir-native",
  "emscripten",
]);

const JSON_TRACE_CARRIERS = Object.freeze({
  allowBigInt: false,
  allowNumber: false,
  allowString: true,
});

const ADAPTER_TRACE_CARRIERS = Object.freeze({
  allowBigInt: true,
  allowNumber: true,
  allowString: false,
});

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function sha256Json(obj) {
  return sha256(Buffer.from(JSON.stringify(obj), "utf8"));
}

function bytesEqual(a, b) {
  if (a.byteLength !== b.byteLength) return false;
  return Buffer.compare(a, b) === 0;
}

function collectJsFiles(dirPath) {
  const out = [];
  if (!existsSync(dirPath)) return out;
  const walk = (cur) => {
    for (const entry of readdirSync(cur, { withFileTypes: true })) {
      const full = join(cur, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && /\.(?:m?js)$/.test(entry.name)) out.push(full);
    }
  };
  walk(dirPath);
  out.sort((a, b) => relative(dirPath, a).localeCompare(relative(dirPath, b)));
  return out;
}

async function hashTrackedFiles(tracked) {
  const result = {};
  for (const [role, filePath] of Object.entries(tracked)) {
    if (!filePath) continue;
    const bytes = await readFile(filePath);
    result[role] = {
      path: filePath,
      bytes: bytes.byteLength,
      sha256: sha256(bytes),
    };
  }
  return result;
}

function makeIdentityVerifier(trackedFiles, initialHashes) {
  return async function verifyIdentity() {
    const changes = [];
    for (const [role, filePath] of Object.entries(trackedFiles)) {
      if (!filePath) continue;
      if (!existsSync(filePath)) {
        changes.push({ role, path: filePath, reason: "missing_after_run" });
        continue;
      }
      const bytes = await readFile(filePath);
      const actualSha = sha256(bytes);
      const expectedSha = initialHashes[role]?.sha256;
      if (actualSha !== expectedSha) {
        changes.push({
          role,
          path: filePath,
          reason: "sha256_changed",
          before: expectedSha,
          after: actualSha,
        });
      }
    }
    return {
      checkedAt: new Date().toISOString(),
      checkedRoles: Object.keys(trackedFiles).filter((k) => Boolean(trackedFiles[k])),
      drifted: changes.length > 0,
      changes,
    };
  };
}

function requireNonEmptyPath(value, message) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(message);
  }
  return resolve(value);
}

export function parsePrettyMBackendSpec(spec) {
  const colonIdx = spec.indexOf(":");
  if (colonIdx === -1) {
    if (!PRETTY_M_BACKENDS.includes(spec)) {
      throw new Error(
        `unknown prettyM backend "${spec}"; expected one of ${PRETTY_M_BACKENDS.join(", ")}`,
      );
    }
    return { kind: spec, overridePath: null, overrideIrpkgPath: null, label: spec };
  }
  const kind = spec.slice(0, colonIdx);
  const rawOverride = spec.slice(colonIdx + 1);
  if (!PRETTY_M_BACKENDS.includes(kind)) {
    throw new Error(
      `unknown prettyM backend "${kind}" in "${spec}"; expected one of ${PRETTY_M_BACKENDS.join(", ")}`,
    );
  }
  if (!rawOverride) {
    throw new Error(`empty override path in backend spec "${spec}"`);
  }
  if (kind === "vir" && rawOverride.includes(",")) {
    const parts = rawOverride.split(",");
    if (parts.length !== 2 || !parts[0] || !parts[1]) {
      throw new Error(
        `invalid paired VIR override "${spec}"; expected vir:<wasmPath>,<irpkgPath>`,
      );
    }
    return {
      kind,
      overridePath: resolve(parts[0]),
      overrideIrpkgPath: resolve(parts[1]),
      label: spec,
    };
  }
  return {
    kind,
    overridePath: resolve(rawOverride),
    overrideIrpkgPath: null,
    label: spec,
  };
}

async function createNativeBackend(spec, cfg) {
  const rawBin =
    spec.overridePath ??
    cfg.nativeBin ??
    (cfg.projectDir ? join(cfg.projectDir, ".lake/build/bin/prettyMSliceBench") : null);
  const binPath = requireNonEmptyPath(
    rawBin,
    "native: missing binary path (pass --native-bin PATH or --project-dir PATH)",
  );
  if (!existsSync(binPath)) {
    throw new Error(
      `native prettyM bench binary not found at ${binPath} (build prettyMSliceBench or pass --native-bin PATH)`,
    );
  }
  const tracked = { binary: binPath };
  const hashes = await hashTrackedFiles(tracked);
  const scratchDir = await mkdtemp(join(tmpdir(), "hillclimb-prettym-native-"));
  const timingBoundary =
    "in-process pure prettyFormatTraceRaw (IO.monoNanosNow); compact JSON request parsed once outside timer";
  const executionFingerprint = sha256Json({
    kind: "native-lean-c",
    binarySha256: hashes.binary.sha256,
  });
  const identity = {
    backend: "native",
    label: spec.label,
    kind: "native-lean-c",
    timingBoundary,
    executionFingerprint,
    binaryPath: binPath,
    binarySha256: hashes.binary.sha256,
    binaryBytes: hashes.binary.bytes,
  };
  identity.identitySha256 = sha256Json(identity);

  let callSeq = 0;
  return {
    id: "native",
    label: spec.label,
    kind: "native",
    profileMode: "native",
    timingBoundary,
    sidecarPath: null,
    identity,
    verifyIdentity: makeIdentityVerifier(tracked, hashes),
    async runOnce(request) {
      callSeq += 1;
      const inFile = join(scratchDir, `in-${callSeq}.json`);
      const outFile = join(scratchDir, `out-${callSeq}.json`);
      await writeFile(inFile, JSON.stringify(request), "utf8");
      const stdout = execFileSync(
        binPath,
        ["--input", inFile, "--out-bytes", outFile, "--warmup", "0", "--repeats", "1"],
        { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 },
      ).trim();
      const parsed = JSON.parse(stdout);
      const trace = normalizeTrace(JSON.parse(await readFile(outFile, "utf8")), {
        context: "prettyM(native)",
        ...JSON_TRACE_CARRIERS,
      });
      return {
        trace,
        bytes: canonicalTraceBytes(trace, JSON_TRACE_CARRIERS),
        elapsedNs: Number(parsed.samplesNs[0]),
      };
    },
    async runSteady(request, { warmup = 2, repeats = 5 } = {}) {
      callSeq += 1;
      const inFile = join(scratchDir, `steady-in-${callSeq}.json`);
      const outFile = join(scratchDir, `steady-out-${callSeq}.json`);
      await writeFile(inFile, JSON.stringify(request), "utf8");
      const stdout = execFileSync(
        binPath,
        [
          "--input",
          inFile,
          "--out-bytes",
          outFile,
          "--warmup",
          String(warmup),
          "--repeats",
          String(repeats),
        ],
        { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 },
      ).trim();
      const parsed = JSON.parse(stdout);
      if (parsed.allRepeatsEqual === false) {
        throw new Error("native prettyM: nondeterministic output detected across repeats");
      }
      if (repeats > 1 && parsed.allRepeatsEqual !== true) {
        throw new Error(
          `native binary ${binPath} does not report allRepeatsEqual for repeats=${repeats}; rebuild prettyMSliceBench or pass --repeats 1`,
        );
      }
      const trace = normalizeTrace(JSON.parse(await readFile(outFile, "utf8")), {
        context: "prettyM(native)",
        ...JSON_TRACE_CARRIERS,
      });
      return {
        trace,
        bytes: canonicalTraceBytes(trace, JSON_TRACE_CARRIERS),
        samplesNs: parsed.samplesNs.map(Number),
        allRepeatsValidated: parsed.allRepeatsEqual === true || repeats <= 1,
      };
    },
    async prepareNativeProfileCommand(request, { warmup = 2, repeats = 100, outBytesPath } = {}) {
      callSeq += 1;
      const inFile = join(scratchDir, `profile-in-${callSeq}.json`);
      await writeFile(inFile, JSON.stringify(request), "utf8");
      const args = [
        "--input",
        inFile,
        "--warmup",
        String(warmup),
        "--repeats",
        String(repeats),
        "--steady-only",
      ];
      if (outBytesPath) args.push("--out-bytes", outBytesPath);
      return {
        command: binPath,
        args,
        cwd: scratchDir,
        parseOutputFile: async (p) => {
          const trace = normalizeTrace(JSON.parse(await readFile(p, "utf8")), {
            context: "prettyM(native)",
            ...JSON_TRACE_CARRIERS,
          });
          return { trace, bytes: canonicalTraceBytes(trace, JSON_TRACE_CARRIERS) };
        },
      };
    },
    async dispose() {
      await rm(scratchDir, { recursive: true, force: true });
    },
  };
}

async function createVirBackend(spec, cfg, { forProfile = false } = {}) {
  const virRoot = requireNonEmptyPath(cfg.virRoot, `${spec.kind}: --vir-root PATH is required`);
  const wasmPath = requireNonEmptyPath(
    spec.overridePath ??
      (forProfile
        ? cfg.virDevWasm ??
          (cfg.virWasm
            ? existsSync(cfg.virWasm.replace(/\.wasm$/, ".dev.wasm"))
              ? cfg.virWasm.replace(/\.wasm$/, ".dev.wasm")
              : cfg.virWasm
            : join(virRoot, "web/public/vir-upstream.dev.wasm"))
        : cfg.virWasm ?? join(virRoot, "web/public/vir-upstream.wasm")),
    `${spec.kind}: Wasm path is required (pass --vir-wasm PATH)`,
  );
  const irpkgPath = requireNonEmptyPath(
    spec.overrideIrpkgPath ?? cfg.virIrpkg,
    "vir: .irpkg path is required (pass --vir-irpkg PATH)",
  );
  const runtimeJsPath = join(virRoot, "web/src/vir-runtime-node.js");
  for (const [label, p] of [
    ["Wasm binary", wasmPath],
    [".irpkg", irpkgPath],
    ["VIR Node runtime JS", runtimeJsPath],
  ]) {
    if (!existsSync(p)) throw new Error(`${spec.kind}: ${label} not found at ${p}`);
  }

  const slice = JSON.parse(await readFile(join(sliceDir, "slice.json"), "utf8"));
  const exportName = slice.entry.virExport;
  const runtimeSrcDir = join(virRoot, "web/src");
  const runtimeJsFiles = collectJsFiles(runtimeSrcDir);
  const tracked = {
    wasm: wasmPath,
    irpkg: irpkgPath,
    runtimeJs: runtimeJsPath,
  };
  for (const jsFile of runtimeJsFiles) {
    const rel = relative(runtimeSrcDir, jsFile).split("\\").join("/");
    tracked[`runtimeSrc:${rel}`] = jsFile;
  }
  const hashes = await hashTrackedFiles(tracked);
  const runtimeJsTreeSha256 = sha256Json(
    runtimeJsFiles.map((jsFile) => {
      const rel = relative(runtimeSrcDir, jsFile).split("\\").join("/");
      return [rel, hashes[`runtimeSrc:${rel}`].sha256];
    }),
  );

  const { createVirRuntime } = await import(pathToFileURL(runtimeJsPath).href);
  const [wasmBytes, irpkgBytes] = await Promise.all([readFile(wasmPath), readFile(irpkgPath)]);
  const t0 = performance.now();
  const runtime = await createVirRuntime({ wasmBytes, irPackageSet: [irpkgBytes] });
  const prepareMs = performance.now() - t0;
  try {
    assert.notEqual(
      runtime.findManifestEntry(exportName),
      null,
      `${spec.kind}: missing export ${exportName}`,
    );
  } catch (error) {
    runtime.dispose();
    throw error;
  }

  const timingBoundary =
    "VIR runtime.call(prettyFormatTraceRaw) including JS<->Wasm Std.Format lowering & raw trace lifting; event reversal and canonicalization excluded from timer";
  const executionFingerprint = sha256Json({
    kind: "vir-wasm32-wasip1",
    exportName,
    wasmSha256: hashes.wasm.sha256,
    irpkgSha256: hashes.irpkg.sha256,
    runtimeJsTreeSha256,
  });
  const identity = {
    backend: "vir",
    label: spec.label,
    kind: "vir-wasm32-wasip1",
    timingBoundary,
    executionFingerprint,
    exportName,
    wasmPath,
    wasmSha256: hashes.wasm.sha256,
    wasmBytes: hashes.wasm.bytes,
    irpkgPath,
    irpkgSha256: hashes.irpkg.sha256,
    irpkgBytes: hashes.irpkg.bytes,
    runtimeJsPath,
    runtimeJsSha256: hashes.runtimeJs.sha256,
    runtimeJsFileCount: runtimeJsFiles.length,
    runtimeJsTreeSha256,
    forProfile,
  };
  identity.identitySha256 = sha256Json(identity);

  const invokeRaw = (normReq) =>
    runtime.call(
      exportName,
      normReq.virFormat,
      normReq.width,
      normReq.indent,
      normReq.column,
    );

  return {
    id: "vir",
    label: spec.label,
    kind: "wasm",
    profileMode: "v8-cpu",
    timingBoundary,
    sidecarPath: null,
    prepareMs,
    identity,
    verifyIdentity: makeIdentityVerifier(tracked, hashes),
    prepareRequest(request) {
      return normalizePrettyRequest(request);
    },
    async runOnce(request, { skipCanonicalBytes = false, preNormalizedRequest = null } = {}) {
      const normReq = preNormalizedRequest ?? normalizePrettyRequest(request);
      const start = process.hrtime.bigint();
      const raw = invokeRaw(normReq);
      const elapsedNs = Number(process.hrtime.bigint() - start);
      if (skipCanonicalBytes) {
        return { rawVirTrace: raw, bytes: null, elapsedNs };
      }
      const trace = normalizeVirTrace(raw, "prettyM(vir)");
      return { trace, bytes: canonicalTraceBytes(trace, JSON_TRACE_CARRIERS), elapsedNs };
    },
    async runSteady(request, { warmup = 2, repeats = 5 } = {}) {
      const normReq = normalizePrettyRequest(request);
      let lastRaw = null;
      for (let w = 0; w < warmup; w += 1) {
        lastRaw = invokeRaw(normReq);
      }
      const samplesNs = [];
      let firstBytes = null;
      let lastTrace = null;
      let lastBytes = null;
      for (let r = 0; r < repeats; r += 1) {
        const start = process.hrtime.bigint();
        const raw = invokeRaw(normReq);
        samplesNs.push(Number(process.hrtime.bigint() - start));
        const trace = normalizeVirTrace(raw, "prettyM(vir)");
        const bytes = canonicalTraceBytes(trace, JSON_TRACE_CARRIERS);
        if (firstBytes === null) firstBytes = bytes;
        else assert.ok(bytesEqual(bytes, firstBytes), `vir: repeat ${r + 1} drifted from repeat 1`);
        lastRaw = raw;
        lastTrace = trace;
        lastBytes = bytes;
      }
      if (!lastTrace) {
        lastRaw = invokeRaw(normReq);
        lastTrace = normalizeVirTrace(lastRaw, "prettyM(vir)");
        lastBytes = canonicalTraceBytes(lastTrace, JSON_TRACE_CARRIERS);
      }
      return { trace: lastTrace, bytes: lastBytes, samplesNs, allRepeatsValidated: true };
    },
    finalizeProfileResult(res) {
      const trace = normalizeVirTrace(res.rawVirTrace, "prettyM(vir)");
      return { trace, bytes: canonicalTraceBytes(trace, JSON_TRACE_CARRIERS) };
    },
    async dispose() {
      runtime.dispose();
    },
  };
}

async function createFirNativeBackend(spec, cfg) {
  const pkgDir = requireNonEmptyPath(
    spec.overridePath ?? cfg.firPackage,
    "fir-native: package directory is required (pass --fir-package DIR)",
  );
  if (!existsSync(pkgDir)) {
    throw new Error(`fir-native: package directory not found at "${pkgDir}"`);
  }
  const wasmPath = join(pkgDir, "prettyM.wasm");
  const manifestPath = join(pkgDir, "prettyM.wasm.json");
  const buildPath = join(pkgDir, "BUILD.json");
  const adapterPath = join(pkgDir, "prettyM-browser-adapter.mjs");
  const sidecarPath = join(pkgDir, "prettyM.wasm.functions.json");

  for (const p of [wasmPath, manifestPath, buildPath, adapterPath]) {
    if (!existsSync(p)) throw new Error(`fir-native prettyM: missing required file ${p}`);
  }
  const hasSidecar = existsSync(sidecarPath);
  const packageJsFiles = collectJsFiles(pkgDir);
  const tracked = {
    wasm: wasmPath,
    manifest: manifestPath,
    build: buildPath,
    adapterJs: adapterPath,
    sidecar: hasSidecar ? sidecarPath : null,
  };
  for (const jsFile of packageJsFiles) {
    const rel = relative(pkgDir, jsFile).split("\\").join("/");
    tracked[`packageJs:${rel}`] = jsFile;
  }
  const hashes = await hashTrackedFiles(tracked);
  const packageJsTreeSha256 = sha256Json(
    packageJsFiles.map((jsFile) => {
      const rel = relative(pkgDir, jsFile).split("\\").join("/");
      return [rel, hashes[`packageJs:${rel}`].sha256];
    }),
  );

  if (hasSidecar) {
    const sidecarDoc = JSON.parse(await readFile(sidecarPath, "utf8"));
    const sidecarWasmSha = sidecarDoc.artifact?.sha256 ?? sidecarDoc.wasmSha256 ?? null;
    const sidecarWasmBytes = sidecarDoc.artifact?.byteLength ?? sidecarDoc.wasmBytes ?? null;
    if (sidecarWasmSha && sidecarWasmSha !== hashes.wasm.sha256) {
      throw new Error(
        `fir-native prettyM: stale sidecar ${sidecarPath} targets sha256:${sidecarWasmSha}, but ${wasmPath} is sha256:${hashes.wasm.sha256}`,
      );
    }
    if (sidecarWasmBytes !== null && sidecarWasmBytes !== hashes.wasm.bytes) {
      throw new Error(
        `fir-native prettyM: stale sidecar ${sidecarPath} targets ${sidecarWasmBytes} bytes, but ${wasmPath} is ${hashes.wasm.bytes} bytes`,
      );
    }
  }

  const [wasmBytes, manifestRaw, buildRaw, adapterMod] = await Promise.all([
    readFile(wasmPath),
    readFile(manifestPath, "utf8"),
    readFile(buildPath, "utf8"),
    import(pathToFileURL(adapterPath).href),
  ]);
  const manifest = JSON.parse(manifestRaw);
  const build = JSON.parse(buildRaw);
  const t0 = performance.now();
  const adapter = await adapterMod.createPrettyMAdapter({
    bytes: wasmBytes,
    manifest,
    build,
  });
  const prepareMs = performance.now() - t0;

  const timingBoundary =
    "FIR adapter.render(request) including JS<->Wasm Std.Format encoding, Wasm prettyFormatTraceRaw, and JS trace decoding; canonicalization excluded from timer";
  const executionFingerprint = sha256Json({
    kind: "fir-resident-wasm",
    entry: manifest.entry,
    wasmSha256: hashes.wasm.sha256,
    manifestSha256: hashes.manifest.sha256,
    packageJsTreeSha256,
  });
  const identity = {
    backend: "fir-native",
    label: spec.label,
    kind: "fir-resident-wasm",
    timingBoundary,
    executionFingerprint,
    entry: manifest.entry,
    packageDir: pkgDir,
    wasmPath,
    wasmSha256: hashes.wasm.sha256,
    wasmBytes: hashes.wasm.bytes,
    manifestSha256: hashes.manifest.sha256,
    buildSha256: hashes.build.sha256,
    adapterJsPath: adapterPath,
    adapterJsSha256: hashes.adapterJs.sha256,
    packageJsFileCount: packageJsFiles.length,
    packageJsTreeSha256,
    sidecarPath: hasSidecar ? sidecarPath : null,
    sidecarSha256: hasSidecar ? hashes.sidecar.sha256 : null,
  };
  identity.identitySha256 = sha256Json(identity);

  return {
    id: "fir-native",
    label: spec.label,
    kind: "wasm",
    profileMode: "v8-cpu",
    timingBoundary,
    sidecarPath: hasSidecar ? sidecarPath : null,
    prepareMs,
    identity,
    verifyIdentity: makeIdentityVerifier(tracked, hashes),
    async runOnce(request, { skipCanonicalBytes = false } = {}) {
      const start = process.hrtime.bigint();
      const res = adapter.render(request);
      const elapsedNs = Number(process.hrtime.bigint() - start);
      if (skipCanonicalBytes) {
        return { trace: res.trace, bytes: null, elapsedNs };
      }
      const trace = normalizeTrace(res.trace, {
        context: "prettyM(fir-native)",
        ...ADAPTER_TRACE_CARRIERS,
      });
      return { trace, bytes: canonicalTraceBytes(trace, JSON_TRACE_CARRIERS), elapsedNs };
    },
    async runSteady(request, { warmup = 2, repeats = 5 } = {}) {
      let lastRes = null;
      for (let w = 0; w < warmup; w += 1) {
        lastRes = adapter.render(request);
      }
      const samplesNs = [];
      let firstBytes = null;
      let lastTrace = null;
      let lastBytes = null;
      for (let r = 0; r < repeats; r += 1) {
        const start = process.hrtime.bigint();
        const res = adapter.render(request);
        samplesNs.push(Number(process.hrtime.bigint() - start));
        const trace = normalizeTrace(res.trace, {
          context: "prettyM(fir-native)",
          ...ADAPTER_TRACE_CARRIERS,
        });
        const bytes = canonicalTraceBytes(trace, JSON_TRACE_CARRIERS);
        if (firstBytes === null) firstBytes = bytes;
        else assert.ok(bytesEqual(bytes, firstBytes), `fir-native prettyM: repeat ${r + 1} drifted from repeat 1`);
        lastRes = res;
        lastTrace = trace;
        lastBytes = bytes;
      }
      if (!lastTrace) {
        lastRes = adapter.render(request);
        lastTrace = normalizeTrace(lastRes.trace, {
          context: "prettyM(fir-native)",
          ...ADAPTER_TRACE_CARRIERS,
        });
        lastBytes = canonicalTraceBytes(lastTrace, JSON_TRACE_CARRIERS);
      }
      return { trace: lastTrace, bytes: lastBytes, samplesNs, allRepeatsValidated: true };
    },
    finalizeProfileResult(res) {
      const trace = normalizeTrace(res.trace, {
        context: "prettyM(fir-native)",
        ...ADAPTER_TRACE_CARRIERS,
      });
      return { trace, bytes: canonicalTraceBytes(trace, JSON_TRACE_CARRIERS) };
    },
    async dispose() {
      if (typeof adapter.dispose === "function") adapter.dispose();
    },
  };
}

function verifyManifestArtifact(label, filePath, bytes, declared) {
  if (!declared || typeof declared !== "object") return;
  const expectedBytes = declared.byteLength ?? declared.bytes ?? null;
  if (expectedBytes !== null && bytes.byteLength !== expectedBytes) {
    throw new Error(
      `Emscripten prettyM manifest mismatch for ${label} (${filePath}): declared ${expectedBytes} bytes, found ${bytes.byteLength} bytes`,
    );
  }
  if (declared.sha256) {
    const actualSha = sha256(bytes);
    if (actualSha !== declared.sha256) {
      throw new Error(
        `Emscripten prettyM manifest mismatch for ${label} (${filePath}): declared sha256:${declared.sha256}, found sha256:${actualSha}`,
      );
    }
  }
}

async function createEmscriptenBackend(spec, cfg, { forProfile = false } = {}) {
  const pkgDir = requireNonEmptyPath(
    spec.overridePath ??
      (forProfile && cfg.emscriptenProfilePackage
        ? cfg.emscriptenProfilePackage
        : cfg.emscriptenPackage),
    "emscripten: package directory is required (pass --emscripten-package DIR)",
  );
  if (!existsSync(pkgDir)) {
    throw new Error(`emscripten prettyM: package directory not found at "${pkgDir}"`);
  }
  const manifestPath = join(pkgDir, "prettyM.manifest.json");
  const adapterPath = join(pkgDir, "prettyM-emscripten-adapter.mjs");
  for (const p of [manifestPath, adapterPath]) {
    if (!existsSync(p)) throw new Error(`emscripten prettyM: missing required file ${p}`);
  }
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  const wasmPath = join(pkgDir, manifest.artifacts?.wasm?.file ?? "prettyM.wasm");
  const moduleJsPath = join(pkgDir, manifest.artifacts?.module?.file ?? "prettyM.mjs");
  for (const p of [wasmPath, moduleJsPath]) {
    if (!existsSync(p)) throw new Error(`emscripten prettyM: missing required file ${p}`);
  }

  const [wasmBytes, moduleJsBytes] = await Promise.all([
    readFile(wasmPath),
    readFile(moduleJsPath),
  ]);
  verifyManifestArtifact("wasm", wasmPath, wasmBytes, manifest.artifacts?.wasm);
  verifyManifestArtifact("module", moduleJsPath, moduleJsBytes, manifest.artifacts?.module);

  const packageJsFiles = collectJsFiles(pkgDir);
  const tracked = {
    wasm: wasmPath,
    moduleJs: moduleJsPath,
    manifest: manifestPath,
    adapterJs: adapterPath,
  };
  for (const jsFile of packageJsFiles) {
    const rel = relative(pkgDir, jsFile).split("\\").join("/");
    tracked[`packageJs:${rel}`] = jsFile;
  }
  const hashes = await hashTrackedFiles(tracked);
  const packageJsTreeSha256 = sha256Json(
    packageJsFiles.map((jsFile) => {
      const rel = relative(pkgDir, jsFile).split("\\").join("/");
      return [rel, hashes[`packageJs:${rel}`].sha256];
    }),
  );

  const adapterMod = await import(pathToFileURL(adapterPath).href);
  const t0 = performance.now();
  const adapter = await adapterMod.loadEmscriptenPrettyMAdapter(manifestPath);
  const prepareMs = performance.now() - t0;

  const timingBoundary =
    "Emscripten adapter.render(request) including JS<->Wasm wire encoding, Wasm prettyM render, and JS trace decoding; canonicalization excluded from timer";
  const executionFingerprint = sha256Json({
    kind: "lean-c-llvm-emscripten",
    wasmSha256: hashes.wasm.sha256,
    moduleJsSha256: hashes.moduleJs.sha256,
    manifestSha256: hashes.manifest.sha256,
    packageJsTreeSha256,
  });
  const identity = {
    backend: "emscripten",
    label: spec.label,
    kind: "lean-c-llvm-emscripten",
    timingBoundary,
    executionFingerprint,
    packageDir: pkgDir,
    wasmPath,
    wasmSha256: hashes.wasm.sha256,
    wasmBytes: hashes.wasm.bytes,
    moduleJsPath,
    moduleJsSha256: hashes.moduleJs.sha256,
    manifestSha256: hashes.manifest.sha256,
    packageJsFileCount: packageJsFiles.length,
    packageJsTreeSha256,
    forProfile,
  };
  identity.identitySha256 = sha256Json(identity);

  return {
    id: "emscripten",
    label: spec.label,
    kind: "wasm",
    profileMode: "v8-cpu",
    timingBoundary,
    sidecarPath: null,
    prepareMs,
    identity,
    verifyIdentity: makeIdentityVerifier(tracked, hashes),
    async runOnce(request, { skipCanonicalBytes = false } = {}) {
      const start = process.hrtime.bigint();
      const res = adapter.render(request);
      const elapsedNs = Number(process.hrtime.bigint() - start);
      if (skipCanonicalBytes) {
        return { trace: res.trace, bytes: null, elapsedNs };
      }
      const trace = normalizeTrace(res.trace, {
        context: "prettyM(emscripten)",
        ...ADAPTER_TRACE_CARRIERS,
      });
      return { trace, bytes: canonicalTraceBytes(trace, JSON_TRACE_CARRIERS), elapsedNs };
    },
    async runSteady(request, { warmup = 2, repeats = 5 } = {}) {
      let lastRes = null;
      for (let w = 0; w < warmup; w += 1) {
        lastRes = adapter.render(request);
      }
      const samplesNs = [];
      let firstBytes = null;
      let lastTrace = null;
      let lastBytes = null;
      for (let r = 0; r < repeats; r += 1) {
        const start = process.hrtime.bigint();
        const res = adapter.render(request);
        samplesNs.push(Number(process.hrtime.bigint() - start));
        const trace = normalizeTrace(res.trace, {
          context: "prettyM(emscripten)",
          ...ADAPTER_TRACE_CARRIERS,
        });
        const bytes = canonicalTraceBytes(trace, JSON_TRACE_CARRIERS);
        if (firstBytes === null) firstBytes = bytes;
        else assert.ok(bytesEqual(bytes, firstBytes), `emscripten prettyM: repeat ${r + 1} drifted from repeat 1`);
        lastRes = res;
        lastTrace = trace;
        lastBytes = bytes;
      }
      if (!lastTrace) {
        lastRes = adapter.render(request);
        lastTrace = normalizeTrace(lastRes.trace, {
          context: "prettyM(emscripten)",
          ...ADAPTER_TRACE_CARRIERS,
        });
        lastBytes = canonicalTraceBytes(lastTrace, JSON_TRACE_CARRIERS);
      }
      return { trace: lastTrace, bytes: lastBytes, samplesNs, allRepeatsValidated: true };
    },
    finalizeProfileResult(res) {
      const trace = normalizeTrace(res.trace, {
        context: "prettyM(emscripten)",
        ...ADAPTER_TRACE_CARRIERS,
      });
      return { trace, bytes: canonicalTraceBytes(trace, JSON_TRACE_CARRIERS) };
    },
    async dispose() {
      adapter.dispose();
    },
  };
}

export async function openPrettyMBackend(specString, cfg, opts = {}) {
  const spec = parsePrettyMBackendSpec(specString);
  switch (spec.kind) {
    case "native":
      return createNativeBackend(spec, cfg);
    case "vir":
      return createVirBackend(spec, cfg, opts);
    case "fir-native":
      return createFirNativeBackend(spec, cfg);
    case "emscripten":
      return createEmscriptenBackend(spec, cfg, opts);
    default:
      throw new Error(`unhandled prettyM backend kind: ${spec.kind}`);
  }
}
