import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";

const REQUIRED_EXPORTS = Object.freeze([
  "fir_lean_zip_c_input_alloc",
  "fir_lean_zip_c_compress",
  "fir_lean_zip_c_result_ptr",
  "fir_lean_zip_c_result_len",
  "fir_lean_zip_c_release",
]);

/**
 * Load a lean-zip Emscripten package directory in Node.
 * Accepts either a package containing `lean-zip-emscripten-adapter.mjs` or
 * directly loads `lean-zip-emscripten.mjs` + `lean-zip-emscripten.wasm`.
 */
export async function loadEmscriptenLeanZipPackage(packageDir) {
  const dir = resolve(packageDir);
  const manifestPath = join(dir, "lean-zip-emscripten.manifest.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  const wasmFile = manifest.artifacts?.wasm?.file ?? "lean-zip-emscripten.wasm";
  const jsFile = manifest.artifacts?.module?.file ?? "lean-zip-emscripten.mjs";
  const wasmPath = join(dir, wasmFile);
  const jsPath = join(dir, jsFile);

  const t0 = performance.now();
  const [wasmBytes, mod] = await Promise.all([
    readFile(wasmPath),
    import(pathToFileURL(jsPath).href),
  ]);
  const factory = mod.default;
  if (typeof factory !== "function") {
    throw new Error(`Emscripten module ${jsPath} has no default factory export`);
  }
  const instance = await factory({
    wasmBinary: wasmBytes,
    locateFile: (file) => join(dirname(wasmPath), file),
  });

  const initSymbol = manifest.abi?.initialize ?? "fir_lcnf_c_initialize";
  const initFn = instance[`_${initSymbol}`] ?? instance.asm?.[initSymbol];
  if (typeof initFn !== "function") {
    throw new Error(`Emscripten lean-zip package missing initializer ${initSymbol}`);
  }
  const initCode = initFn();
  if (initCode !== 0) {
    throw new Error(`Emscripten module initializer ${initSymbol} failed with status ${initCode}`);
  }
  const prepareMs = performance.now() - t0;

  const getExport = (name) => instance[`_${name}`] ?? instance.asm?.[name];
  const exports = {};
  for (const name of REQUIRED_EXPORTS) {
    const fn = getExport(name);
    if (typeof fn !== "function") {
      throw new Error(`Emscripten lean-zip package missing export ${name}`);
    }
    exports[name] = fn;
  }
  if (!(instance.HEAPU8 instanceof Uint8Array)) {
    throw new Error("Emscripten lean-zip package does not expose HEAPU8");
  }

  let disposed = false;
  return {
    manifest,
    wasmPath,
    wasmBytes,
    prepareMs,
    compressRaw(input, level) {
      if (disposed) throw new Error("Emscripten adapter has been disposed");
      const ptr = exports.fir_lean_zip_c_input_alloc(input.byteLength);
      if (ptr === 0) throw new Error("fir_lean_zip_c_input_alloc failed");
      try {
        if (input.byteLength !== 0) {
          instance.HEAPU8.set(input, ptr);
        }
        const status = exports.fir_lean_zip_c_compress(input.byteLength, level);
        if (status !== 0) {
          throw new Error(`fir_lean_zip_c_compress failed with status ${status}`);
        }
        const outPtr = exports.fir_lean_zip_c_result_ptr();
        const outLen = exports.fir_lean_zip_c_result_len();
        return instance.HEAPU8.slice(outPtr, outPtr + outLen);
      } finally {
        exports.fir_lean_zip_c_release();
      }
    },
    dispose() {
      if (!disposed) {
        exports.fir_lean_zip_c_release();
        disposed = true;
      }
    },
  };
}
