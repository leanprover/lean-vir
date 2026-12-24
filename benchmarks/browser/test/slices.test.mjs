import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { deflateRawSync } from "node:zlib";

import { appRoot } from "../scripts/package-root.mjs";
import {
  makeBenchmarkInput,
  sha256Bytes,
  verifyIndependentInflate,
} from "../slices/lean-zip/vectors.mjs";
import {
  CANONICAL_VECTORS as PRETTY_M_CANONICAL_VECTORS,
  normalizeVirTrace,
  sha256Text,
  toVirStdFormat,
} from "../slices/prettyM/vectors.mjs";

const revisionPattern = /^[0-9a-f]{40}$/;

test("lean-zip upstream-direct slice descriptor and client-native extern manifest are valid", async () => {
  const slice = JSON.parse(
    await readFile(join(appRoot, "slices/lean-zip/slice.json"), "utf8"),
  );
  assert.equal(slice.schemaVersion, 1);
  assert.equal(slice.kind, "bench-slice/v1");
  assert.equal(slice.id, "lean-zip");
  assert.equal(slice.notFrozenCatalogSet, true);
  assert.equal(
    slice.sources["lean-zip"].repository,
    "https://github.com/ejgallego/lean-zip",
  );
  assert.match(slice.sources["lean-zip"].revision, revisionPattern);
  assert.match(slice.sources["lean-zip"].upstreamBase, revisionPattern);
  assert.equal(
    slice.sources["zip-common"].repository,
    "https://github.com/ejgallego/lean-zip-common",
  );
  assert.match(slice.sources["zip-common"].revision, revisionPattern);
  assert.match(slice.sources["zip-common"].upstreamBase, revisionPattern);
  assert.equal(slice.entry.upstream, "Zip.Native.Deflate.deflateRaw");
  assert.equal(slice.entry.virExport, "VirSliceLeanZip.compressRaw");
  assert.equal(slice.entry.virClientNativeExport, "VirSliceLeanZip.compressRawNative");
  assert.ok(slice.studies.quick.some((v) => v.id === "repeated-1k"));
  assert.ok(slice.studies.suite.length >= 3);

  const manifest = JSON.parse(
    await readFile(
      join(appRoot, "slices/lean-zip/externs/vir-native-externs.json"),
      "utf8",
    ),
  );
  assert.equal(manifest.format, "lean-vir-client-native-externs");
  assert.equal(manifest.version, 1);
  assert.deepEqual(manifest.modules, ["Zip.Native.Wide"]);
  assert.deepEqual(manifest.externs, slice.ffiPolicy.virFallbackExterns);
  assert.deepEqual(manifest.providerSources, slice.ffiPolicy.upstreamCFfiFiles);
});

test("lean-zip deterministic vector generator produces canonical digests and checks inflate", () => {
  const repeated = makeBenchmarkInput("repeated", 1024);
  assert.equal(repeated.byteLength, 1024);
  assert.equal(
    sha256Bytes(repeated),
    "1af1f5ba952c524f3b65183de10f1cb8116c4707baef5037208dd77ac9f78f56",
  );

  const random = makeBenchmarkInput("random", 4096);
  assert.equal(
    sha256Bytes(random),
    "e12cb0fd5c41f23e77ebade5db1b9fcf0dcd5e0e028de5a2aa032d6679a1edb4",
  );

  const structured = makeBenchmarkInput("structured", 16384);
  assert.equal(
    sha256Bytes(structured),
    "c95c5bc42011b5de5ddde37c878c1c4deee2ff40ede097f27a21e21773b44b14",
  );

  const deflated = new Uint8Array(deflateRawSync(repeated));
  verifyIndependentInflate(deflated, repeated, "self-check");

  const corrupted = new Uint8Array(repeated);
  corrupted[0] ^= 0xff;
  assert.throws(() =>
    verifyIndependentInflate(deflated, corrupted, "negative-check"),
  );
});

test("prettyM stdlib slice descriptor and format/trace helpers are valid", async () => {
  const slice = JSON.parse(
    await readFile(join(appRoot, "slices/prettyM/slice.json"), "utf8"),
  );
  assert.equal(slice.schemaVersion, 1);
  assert.equal(slice.kind, "bench-slice/v1");
  assert.equal(slice.id, "prettyM");
  assert.equal(slice.notFrozenCatalogSet, true);
  assert.deepEqual(slice.sources, {});
  assert.equal(slice.entry.upstream, "Std.Format.prettyM");
  assert.equal(slice.entry.virExport, "VirSlicePrettyM.prettyFormatTraceRaw");
  assert.deepEqual(
    slice.studies.quick,
    PRETTY_M_CANONICAL_VECTORS.map((v) => v.name),
  );
  for (const vector of PRETTY_M_CANONICAL_VECTORS) {
    assert.ok(vector.expectedTrace, `${vector.name} must include full expectedTrace`);
    assert.equal(sha256Text(vector.expectedTrace.text), vector.expectedTextSha256);
    assert.equal(vector.expectedTrace.events.length, vector.expectedEventCount);
  }

  const converted = toVirStdFormat(PRETTY_M_CANONICAL_VECTORS[0].request.format);
  assert.equal(converted.kind, "append");
  assert.equal(converted.fields.arg2.kind, "nest");
  assert.equal(converted.fields.arg2.fields.indent, 2n);

  const normalized = normalizeVirTrace({
    text: "ok",
    eventsRev: [
      { kind: 2, text: "", value: 7n },
      { kind: 0, text: "ok", value: 0n },
    ],
  });
  assert.deepEqual(normalized, {
    text: "ok",
    events: [
      { kind: 0, text: "ok", value: "0" },
      { kind: 2, text: "", value: "7" },
    ],
  });
});

test("illuminate upstream-direct slice descriptor pins exact unmodified upstream revision", async () => {
  const slice = JSON.parse(
    await readFile(join(appRoot, "slices/illuminate/slice.json"), "utf8"),
  );
  assert.equal(slice.schemaVersion, 1);
  assert.equal(slice.kind, "bench-slice/v1");
  assert.equal(slice.id, "illuminate");
  assert.equal(slice.notFrozenCatalogSet, true);
  assert.equal(
    slice.sources.illuminate.repository,
    "https://github.com/leanprover/illuminate",
  );
  assert.match(slice.sources.illuminate.revision, revisionPattern);
  assert.equal(slice.entry.upstream, "Illuminate.Diagram.renderDiagram");
  assert.equal(slice.entry.virExport, "VirSliceIlluminate.renderSceneSvgExport");
  assert.ok(slice.studies.quick.some((v) => v.id === "badge-1"));
  assert.ok(slice.studies.suite.some((v) => v.id === "ring-64"));
});
