/* Copyright (c) 2026 Lean FRO LLC. Released under Apache 2.0. */

import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { wasmDevPublicFile, wasmPublicFile } from "../../scripts/packages/browser-package-config.mjs";
import { evaluate, launchChromium, openChromiumPage } from "../browser/harness.mjs";
import { generateIrPackage } from "./shared.mjs";

const directory = await mkdtemp(join(tmpdir(), "vir-react-portal-"));
let chromium;
let cdp;
try {
  const pkg = join(directory, "portal.irpkg");
  const source = fileURLToPath(new URL("../../fixtures/runtime/ReactPortalPrefix.lean", import.meta.url));
  await generateIrPackage("ReactPortalPrefix", source, pkg, "marked");
  const [packageBytes, bundle] = await Promise.all([
    readFile(pkg),
    build({
      entryPoints: [fileURLToPath(new URL("../browser/react-portal-prefix-entry.js", import.meta.url))],
      bundle: true, write: false, format: "iife", globalName: "virReactPortal",
      platform: "browser", target: "chrome120",
      define: { "process.env.NODE_ENV": JSON.stringify("development") },
    }),
  ]);
  chromium = await launchChromium();
  cdp = await openChromiumPage(chromium);
  await evaluate(cdp, bundle.outputFiles[0].text + "\nvoid 0;");
  for (const profile of [wasmPublicFile, wasmDevPublicFile]) {
    const wasm = await readFile(new URL("../../web/public/" + profile, import.meta.url));
    const result = await evaluate(cdp, `(async () => {
      const bytes = encoded => Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
      try {
        await virReactPortal.checkPortalPrefix(
          bytes("${wasm.toString("base64")}"), bytes("${packageBytes.toString("base64")}")
        );
        return { ok: true };
      } catch (error) { return { ok: false, error: error.stack ?? String(error) }; }
    })()`);
    assert.equal(result.ok, true, `${profile}: ${result.error}`);
    console.log(`Chromium React prefix, portals and JSON-safe containers passed on ${profile}`);
  }
} finally {
  cdp?.close();
  await chromium?.close();
  await rm(directory, { recursive: true, force: true });
}
