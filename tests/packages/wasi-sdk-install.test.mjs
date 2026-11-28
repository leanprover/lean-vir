import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync,
  rmSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";

test("WASI SDK installer retries interrupted and corrupt cached downloads", (t) => {
  const root = mkdtempSync(join(tmpdir(), "vir-wasi-sdk-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const scripts = join(root, "scripts");
  const bin = join(root, "bin");
  const fixture = join(root, "fixture");
  for (const path of [scripts, bin, join(fixture, "wasi-sdk", "bin")])
    mkdirSync(path, { recursive: true });
  copyFileSync(new URL("../../scripts/install-wasi-sdk.sh", import.meta.url),
    join(scripts, "install-wasi-sdk.sh"));
  writeFileSync(join(fixture, "wasi-sdk", "bin", "clang"), "#!/bin/sh\n", { mode: 0o755 });
  const packed = join(root, "fixture.tar.gz");
  execFileSync("tar", ["-czf", packed, "-C", fixture, "wasi-sdk"]);
  const valid = readFileSync(packed);

  writeFileSync(join(bin, "curl"), `#!${process.execPath}
import { copyFileSync, writeFileSync } from "node:fs";
const dest = process.argv[process.argv.indexOf("--output") + 1];
if (process.env.INTERRUPT_DOWNLOAD) {
  writeFileSync(dest, "partial transfer");
  process.exit(18);
}
copyFileSync(process.env.PACKED_SDK, dest);
`, { mode: 0o755 });
  const env = {
    ...process.env, PATH: [bin, process.env.PATH].join(delimiter), PACKED_SDK: packed,
    WASI_SDK_VERSION: "fixture", WASI_SDK_VERSION_FULL: "fixture",
    WASI_SDK_OS: "linux", WASI_SDK_ARCH: "x86_64",
    WASI_SDK_SHA256: createHash("sha256").update(valid).digest("hex"),
  };
  const install = (extra = {}) => spawnSync("bash", [join(scripts, "install-wasi-sdk.sh")],
    { cwd: root, env: { ...env, ...extra }, encoding: "utf8" });
  const cache = join(root, ".tools", "cache");
  const filename = "wasi-sdk-fixture-x86_64-linux.tar.gz";
  const cached = join(cache, filename);
  assert.equal(install({ INTERRUPT_DOWNLOAD: "1" }).status, 18);
  assert.deepEqual(readdirSync(cache), []);
  assert.equal(install().status, 0);
  assert.ok(existsSync(join(root, ".tools", "wasi-sdk", "bin", "clang")));

  writeFileSync(cached, "previous partial transfer");
  assert.equal(install().status, 0);
  assert.deepEqual(readFileSync(cached), valid);
  assert.deepEqual(readdirSync(cache), [filename]);

  writeFileSync(cached, "truncated archive without a pinned checksum");
  assert.equal(install({ WASI_SDK_SHA256: "" }).status, 0);
  assert.deepEqual(readFileSync(cached), valid);
});
