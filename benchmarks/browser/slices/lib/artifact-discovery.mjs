import { existsSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

function isExistingFile(p) {
  if (!p || !existsSync(p)) return false;
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

function isExistingDir(p) {
  if (!p || !existsSync(p)) return false;
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function assertOptionalDirExists(dirPath, flagName) {
  if (dirPath === null || dirPath === undefined) return null;
  const resolved = resolve(dirPath);
  if (!existsSync(resolved)) {
    throw new Error(`${flagName} directory does not exist: "${resolved}"`);
  }
  if (!isExistingDir(resolved)) {
    throw new Error(`${flagName} is not a directory: "${resolved}"`);
  }
  return resolved;
}

function resolveCandidate(explicitValue, candidates, predicate) {
  if (explicitValue !== null && explicitValue !== undefined) {
    const p = resolve(explicitValue);
    return {
      path: p,
      exists: predicate(p),
      source: "explicit",
      checked: [p],
    };
  }
  const checked = [];
  for (const c of candidates) {
    if (!c || !c.path) continue;
    const p = resolve(c.path);
    checked.push(p);
    if (predicate(p)) {
      return { path: p, exists: true, source: c.source, checked };
    }
  }
  return { path: null, exists: false, source: "unresolved", checked };
}

function packageDirWithFile(dirPath, requiredFiles) {
  if (!isExistingDir(dirPath)) return false;
  return requiredFiles.some((f) => isExistingFile(join(dirPath, f)));
}

/**
 * Resolve slice artifact paths from explicit flags plus optional convention
 * roots (`--artifacts-dir`, `--fir-root`, `--vir-root`).
 *
 * Explicit flags always take precedence and are never silently overridden.
 * Explicit `--artifacts-dir` and `--fir-root` fail closed if they do not exist.
 */
export function resolveSliceArtifacts(slice, opts) {
  const virRoot = assertOptionalDirExists(opts.virRoot, "--vir-root");
  const artifactsDir = assertOptionalDirExists(opts.artifactsDir ?? null, "--artifacts-dir");
  const firRoot = assertOptionalDirExists(opts.firRoot ?? null, "--fir-root");
  const projectDir = opts.projectDir ? resolve(opts.projectDir) : null;

  const virWasmRes = resolveCandidate(
    opts.virWasm ?? null,
    virRoot ? [{ path: join(virRoot, "web/public/vir-upstream.wasm"), source: "vir-root" }] : [],
    isExistingFile,
  );
  const virDevCandidates = [];
  if (virWasmRes.path) {
    virDevCandidates.push({
      path: virWasmRes.path.replace(/\.wasm$/, ".dev.wasm"),
      source: virWasmRes.source,
    });
  }
  if (virRoot) {
    virDevCandidates.push({
      path: join(virRoot, "web/public/vir-upstream.dev.wasm"),
      source: "vir-root",
    });
  }
  const virDevWasmRes = resolveCandidate(opts.virDevWasm ?? null, virDevCandidates, isExistingFile);
  const virRuntimeJsPath = virRoot ? join(virRoot, "web/src/vir-runtime-node.js") : null;
  const virRuntimeJsExists = isExistingFile(virRuntimeJsPath);

  const skillDir = opts.profileSkillDir ?? process.env.LEAN_PROFILE_SKILL_DIR ?? null;
  const resolvedSkillDir = skillDir ? resolve(skillDir) : null;
  const buildReviewPy = resolvedSkillDir ? join(resolvedSkillDir, "scripts/build_review.py") : null;
  const summarizeProfilePy = resolvedSkillDir
    ? join(resolvedSkillDir, "scripts/summarize_profile.py")
    : null;
  const leanProfileSkill = {
    dir: resolvedSkillDir,
    buildReviewPy: isExistingFile(buildReviewPy) ? buildReviewPy : null,
    summarizeProfilePy: isExistingFile(summarizeProfilePy) ? summarizeProfilePy : null,
  };

  const nextOpts = { ...opts };
  if (!nextOpts.virWasm && virWasmRes.exists) nextOpts.virWasm = virWasmRes.path;
  if (!nextOpts.virDevWasm && virDevWasmRes.exists) nextOpts.virDevWasm = virDevWasmRes.path;

  const backends = {};

  if (slice === "lean-zip") {
    const nativeRes = resolveCandidate(
      opts.nativeBin ?? null,
      [
        ...(projectDir
          ? [{ path: join(projectDir, ".lake/build/bin/leanZipSliceBench"), source: "project-dir" }]
          : []),
        ...(artifactsDir
          ? [
              {
                path: join(artifactsDir, "lean-zip/vir-and-native/project/.lake/build/bin/leanZipSliceBench"),
                source: "artifacts-dir",
              },
              {
                path: join(artifactsDir, "lean-zip/vir-fallback/project/.lake/build/bin/leanZipSliceBench"),
                source: "artifacts-dir",
              },
              {
                path: join(artifactsDir, "lean-zip/project/.lake/build/bin/leanZipSliceBench"),
                source: "artifacts-dir",
              },
              {
                path: join(artifactsDir, "project/.lake/build/bin/leanZipSliceBench"),
                source: "artifacts-dir",
              },
            ]
          : []),
      ],
      isExistingFile,
    );
    if (!nextOpts.nativeBin && nativeRes.exists) nextOpts.nativeBin = nativeRes.path;

    const fallbackIrpkgRes = resolveCandidate(
      opts.virFallbackIrpkg ?? null,
      artifactsDir
        ? [
            { path: join(artifactsDir, "lean-zip/vir-fallback/lean-zip-slice.irpkg"), source: "artifacts-dir" },
            { path: join(artifactsDir, "lean-zip/vir-and-native/lean-zip-slice.irpkg"), source: "artifacts-dir" },
            { path: join(artifactsDir, "lean-zip/lean-zip-slice.irpkg"), source: "artifacts-dir" },
            { path: join(artifactsDir, "lean-zip-slice.irpkg"), source: "artifacts-dir" },
          ]
        : [],
      isExistingFile,
    );
    if (!nextOpts.virFallbackIrpkg && fallbackIrpkgRes.exists) {
      nextOpts.virFallbackIrpkg = fallbackIrpkgRes.path;
    }
    const probeRes = resolveCandidate(
      opts.virProbeIrpkg ?? null,
      fallbackIrpkgRes.path
        ? [{ path: join(dirname(fallbackIrpkgRes.path), "native-extern-probe.irpkg"), source: fallbackIrpkgRes.source }]
        : [],
      isExistingFile,
    );
    if (!nextOpts.virProbeIrpkg && probeRes.exists) nextOpts.virProbeIrpkg = probeRes.path;

    const cnWasmRes = resolveCandidate(
      opts.virClientNativeWasm ?? null,
      artifactsDir
        ? [
            { path: join(artifactsDir, "lean-zip/vir-client-native/vir-client-native.wasm"), source: "artifacts-dir" },
            { path: join(artifactsDir, "vir-client-native.wasm"), source: "artifacts-dir" },
          ]
        : [],
      isExistingFile,
    );
    if (!nextOpts.virClientNativeWasm && cnWasmRes.exists) {
      nextOpts.virClientNativeWasm = cnWasmRes.path;
    }
    const cnIrpkgRes = resolveCandidate(
      opts.virClientNativeIrpkg ?? null,
      artifactsDir
        ? [
            {
              path: join(artifactsDir, "lean-zip/vir-client-native/lean-zip-slice-client-native.irpkg"),
              source: "artifacts-dir",
            },
            {
              path: join(artifactsDir, "lean-zip-slice-client-native.irpkg"),
              source: "artifacts-dir",
            },
          ]
        : [],
      isExistingFile,
    );
    if (!nextOpts.virClientNativeIrpkg && cnIrpkgRes.exists) {
      nextOpts.virClientNativeIrpkg = cnIrpkgRes.path;
    }

    const firRes = resolveCandidate(
      opts.firPackage ?? null,
      [
        ...(artifactsDir
          ? [
              { path: join(artifactsDir, "lean-zip/fir"), source: "artifacts-dir" },
              { path: join(artifactsDir, "lean-zip/fir-package"), source: "artifacts-dir" },
            ]
          : []),
        ...(firRoot
          ? [
              { path: join(firRoot, ".deps/validation/slices-4371/lean-zip/package"), source: "fir-root" },
              { path: join(firRoot, ".deps/examples-build/lean-zip"), source: "fir-root" },
            ]
          : []),
      ],
      (p) => packageDirWithFile(p, ["lean-zip-raw.wasm"]),
    );
    if (!nextOpts.firPackage && firRes.exists) nextOpts.firPackage = firRes.path;

    const emccRes = resolveCandidate(
      opts.emscriptenPackage ?? null,
      artifactsDir
        ? [
            { path: join(artifactsDir, "lean-zip/emscripten"), source: "artifacts-dir" },
            { path: join(artifactsDir, "lean-zip/emscripten-4371"), source: "artifacts-dir" },
            { path: join(artifactsDir, "emscripten"), source: "artifacts-dir" },
          ]
        : [],
      (p) => packageDirWithFile(p, ["lean-zip-emscripten.manifest.json"]),
    );
    if (!nextOpts.emscriptenPackage && emccRes.exists) nextOpts.emscriptenPackage = emccRes.path;

    backends.native = summarizeBackend("native", { binary: nativeRes }, "Pass --native-bin PATH or build via slices/lean-zip/run-vir-parity.mjs");
    backends["vir-fallback"] = summarizeBackend(
      "vir-fallback",
      {
        wasm: virWasmRes,
        irpkg: fallbackIrpkgRes,
        probeIrpkg: probeRes,
        runtimeJs: { path: virRuntimeJsPath, exists: virRuntimeJsExists, source: "vir-root" },
      },
      "Pass --vir-wasm/--vir-fallback-irpkg or build via slices/lean-zip/run-vir-parity.mjs --route vir-fallback",
    );
    backends["vir-client-native"] = summarizeBackend(
      "vir-client-native",
      {
        wasm: cnWasmRes,
        irpkg: cnIrpkgRes,
        runtimeJs: { path: virRuntimeJsPath, exists: virRuntimeJsExists, source: "vir-root" },
      },
      "Pass --vir-client-native-wasm/--vir-client-native-irpkg or build via slices/lean-zip/run-vir-parity.mjs --route vir-client-native",
    );
    backends["fir-native"] = summarizeBackend(
      "fir-native",
      { packageDir: firRes },
      "Pass --fir-package DIR or --fir-root PATH (containing lean-zip-raw.wasm)",
    );
    backends.emscripten = summarizeBackend(
      "emscripten",
      { packageDir: emccRes },
      "Pass --emscripten-package DIR or build via slices/lean-zip/emscripten/build.mjs",
    );
  } else if (slice === "prettyM") {
    const nativeRes = resolveCandidate(
      opts.nativeBin ?? null,
      [
        ...(projectDir
          ? [{ path: join(projectDir, ".lake/build/bin/prettyMSliceBench"), source: "project-dir" }]
          : []),
        ...(artifactsDir
          ? [
              {
                path: join(artifactsDir, "prettyM/vir-and-native/project/.lake/build/bin/prettyMSliceBench"),
                source: "artifacts-dir",
              },
              {
                path: join(artifactsDir, "prettyM/project/.lake/build/bin/prettyMSliceBench"),
                source: "artifacts-dir",
              },
              {
                path: join(artifactsDir, "project/.lake/build/bin/prettyMSliceBench"),
                source: "artifacts-dir",
              },
            ]
          : []),
      ],
      isExistingFile,
    );
    if (!nextOpts.nativeBin && nativeRes.exists) nextOpts.nativeBin = nativeRes.path;

    const virIrpkgRes = resolveCandidate(
      opts.virIrpkg ?? null,
      artifactsDir
        ? [
            { path: join(artifactsDir, "prettyM/vir-and-native/prettyM-vir.irpkg"), source: "artifacts-dir" },
            { path: join(artifactsDir, "prettyM/prettyM-vir.irpkg"), source: "artifacts-dir" },
            { path: join(artifactsDir, "prettyM-vir.irpkg"), source: "artifacts-dir" },
          ]
        : [],
      isExistingFile,
    );
    if (!nextOpts.virIrpkg && virIrpkgRes.exists) nextOpts.virIrpkg = virIrpkgRes.path;

    const firRes = resolveCandidate(
      opts.firPackage ?? null,
      [
        ...(artifactsDir
          ? [
              { path: join(artifactsDir, "prettyM/fir"), source: "artifacts-dir" },
              { path: join(artifactsDir, "prettyM/fir-package"), source: "artifacts-dir" },
            ]
          : []),
        ...(firRoot
          ? [
              { path: join(firRoot, ".deps/validation/slices-4371/prettyM/package"), source: "fir-root" },
              { path: join(firRoot, ".deps/examples-build/prettyM"), source: "fir-root" },
            ]
          : []),
      ],
      (p) => packageDirWithFile(p, ["prettyM.wasm"]),
    );
    if (!nextOpts.firPackage && firRes.exists) nextOpts.firPackage = firRes.path;

    const emccRes = resolveCandidate(
      opts.emscriptenPackage ?? null,
      artifactsDir
        ? [
            { path: join(artifactsDir, "prettyM/emscripten"), source: "artifacts-dir" },
            { path: join(artifactsDir, "prettyM/emscripten-4371"), source: "artifacts-dir" },
            { path: join(artifactsDir, "emscripten"), source: "artifacts-dir" },
          ]
        : [],
      (p) => packageDirWithFile(p, ["prettyM.manifest.json"]),
    );
    if (!nextOpts.emscriptenPackage && emccRes.exists) nextOpts.emscriptenPackage = emccRes.path;

    backends.native = summarizeBackend("native", { binary: nativeRes }, "Pass --native-bin PATH or build via slices/prettyM/run-vir-parity.mjs");
    backends.vir = summarizeBackend(
      "vir",
      {
        wasm: virWasmRes,
        irpkg: virIrpkgRes,
        runtimeJs: { path: virRuntimeJsPath, exists: virRuntimeJsExists, source: "vir-root" },
      },
      "Pass --vir-wasm/--vir-irpkg or build via slices/prettyM/run-vir-parity.mjs",
    );
    backends["fir-native"] = summarizeBackend(
      "fir-native",
      { packageDir: firRes },
      "Pass --fir-package DIR or --fir-root PATH (containing prettyM.wasm)",
    );
    backends.emscripten = summarizeBackend(
      "emscripten",
      { packageDir: emccRes },
      "Pass --emscripten-package DIR or build via slices/prettyM/emscripten/build.mjs",
    );
  } else if (slice === "illuminate") {
    const nativeRes = resolveCandidate(
      opts.nativeBin ?? null,
      [
        ...(projectDir
          ? [{ path: join(projectDir, ".lake/build/bin/illuminateSliceBench"), source: "project-dir" }]
          : []),
        ...(artifactsDir
          ? [
              {
                path: join(artifactsDir, "illuminate/vir-and-native/project/.lake/build/bin/illuminateSliceBench"),
                source: "artifacts-dir",
              },
              {
                path: join(artifactsDir, "illuminate/project/.lake/build/bin/illuminateSliceBench"),
                source: "artifacts-dir",
              },
              {
                path: join(artifactsDir, "project/.lake/build/bin/illuminateSliceBench"),
                source: "artifacts-dir",
              },
            ]
          : []),
      ],
      isExistingFile,
    );
    if (!nextOpts.nativeBin && nativeRes.exists) nextOpts.nativeBin = nativeRes.path;

    const virIrpkgRes = resolveCandidate(
      opts.virIrpkg ?? null,
      artifactsDir
        ? [
            { path: join(artifactsDir, "illuminate/vir-and-native/illuminate-vir.irpkg"), source: "artifacts-dir" },
            { path: join(artifactsDir, "illuminate/illuminate-vir.irpkg"), source: "artifacts-dir" },
            { path: join(artifactsDir, "illuminate-vir.irpkg"), source: "artifacts-dir" },
          ]
        : [],
      isExistingFile,
    );
    if (!nextOpts.virIrpkg && virIrpkgRes.exists) nextOpts.virIrpkg = virIrpkgRes.path;

    const firRes = resolveCandidate(
      opts.firPackage ?? null,
      [
        ...(artifactsDir
          ? [
              { path: join(artifactsDir, "illuminate/fir"), source: "artifacts-dir" },
              { path: join(artifactsDir, "illuminate/fir-package"), source: "artifacts-dir" },
            ]
          : []),
        ...(firRoot
          ? [
              { path: join(firRoot, ".deps/examples-build/illuminate"), source: "fir-root" },
              { path: join(firRoot, ".deps/validation/slices-4371/illuminate/package"), source: "fir-root" },
            ]
          : []),
      ],
      (p) =>
        packageDirWithFile(p, [
          "illuminate.wasm",
          "illuminate.wasm.manifest.json",
          "illuminate.wasm.json",
          "manifest.json",
        ]),
    );
    if (!nextOpts.firPackage && firRes.exists) nextOpts.firPackage = firRes.path;

    const firRuntimeRes = resolveCandidate(
      opts.firRuntime ?? null,
      [
        ...(firRes.path ? [{ path: join(firRes.path, "fir-wasm-runtime.mjs"), source: firRes.source }] : []),
        ...(firRoot
          ? [{ path: join(firRoot, "integration/wasm-runtime/fir-wasm-runtime.mjs"), source: "fir-root" }]
          : []),
      ],
      isExistingFile,
    );
    if (!nextOpts.firRuntime && firRuntimeRes.exists) nextOpts.firRuntime = firRuntimeRes.path;

    const emccRes = resolveCandidate(
      opts.emscriptenPackage ?? null,
      artifactsDir
        ? [
            { path: join(artifactsDir, "illuminate/emscripten"), source: "artifacts-dir" },
            { path: join(artifactsDir, "illuminate/emscripten-4371"), source: "artifacts-dir" },
            { path: join(artifactsDir, "emscripten"), source: "artifacts-dir" },
          ]
        : [],
      (p) => packageDirWithFile(p, ["illuminate.manifest.json"]),
    );
    if (!nextOpts.emscriptenPackage && emccRes.exists) nextOpts.emscriptenPackage = emccRes.path;

    backends.native = summarizeBackend("native", { binary: nativeRes }, "Pass --native-bin PATH or build via slices/illuminate/run-vir-parity.mjs");
    backends.vir = summarizeBackend(
      "vir",
      {
        wasm: virWasmRes,
        irpkg: virIrpkgRes,
        runtimeJs: { path: virRuntimeJsPath, exists: virRuntimeJsExists, source: "vir-root" },
      },
      "Pass --vir-wasm/--vir-irpkg or build via slices/illuminate/run-vir-parity.mjs",
    );
    backends["fir-native"] = summarizeBackend(
      "fir-native",
      { packageDir: firRes, firRuntime: firRuntimeRes },
      "Pass --fir-package DIR and --fir-runtime PATH (or --fir-root PATH)",
    );
    backends.emscripten = summarizeBackend(
      "emscripten",
      { packageDir: emccRes },
      "Pass --emscripten-package DIR (containing illuminate.manifest.json)",
    );
  }

  return {
    opts: nextOpts,
    report: {
      schemaVersion: "lean-vir.hillclimb-check-env/v1",
      slice,
      virRoot,
      artifactsDir,
      firRoot,
      leanProfileSkill,
      backends,
    },
  };
}

function summarizeBackend(id, fields, hint) {
  const resolved = {};
  const missing = [];
  for (const [role, entry] of Object.entries(fields)) {
    resolved[role] = {
      path: entry.path,
      exists: entry.exists,
      source: entry.source,
    };
    if (!entry.exists) missing.push(role);
  }
  return {
    backend: id,
    ready: missing.length === 0,
    resolved,
    missing,
    ...(missing.length > 0 ? { hint } : {}),
  };
}
