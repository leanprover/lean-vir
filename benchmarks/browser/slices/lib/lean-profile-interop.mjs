import { existsSync } from "node:fs";
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

/**
 * Create a fresh output directory, refusing to overwrite existing evidence
 * (matching lean-profile-skill's no-overwrite rule).
 */
export async function ensureFreshOutDir(outDir, { allowExisting = false } = {}) {
  const resolved = resolve(outDir);
  if (!allowExisting && existsSync(resolved)) {
    throw new Error(
      `refusing to overwrite existing output directory: ${resolved} (pass a fresh --out path)`,
    );
  }
  await mkdir(resolved, { recursive: true });
  return resolved;
}

/**
 * Write a lean-profile-skill compatible AB/BA comparison bundle:
 * - manifest.json
 * - runs.jsonl
 * - identity-check.json
 * - observations.jsonl
 * - compare.json
 */
export async function writeCompareBundle(outDir, bundle) {
  const dir = await ensureFreshOutDir(outDir);
  const manifest = {
    schema_version: "lean-vir.hillclimb-compare/v1",
    created_at: bundle.createdAt,
    slice: bundle.slice,
    case: bundle.caseInfo,
    schedule: bundle.schedule,
    host: bundle.host,
    configurations: {
      baseline: bundle.baseline,
      candidate: bundle.candidate,
    },
  };
  await writeFile(join(dir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);

  const runLines = bundle.runs.map((row) => JSON.stringify(row)).join("\n");
  await writeFile(join(dir, "runs.jsonl"), runLines ? `${runLines}\n` : "");

  const identityCheck = {
    schema_version: "lean-vir.hillclimb-identity-check/v1",
    drift_detected: false,
    baseline_identity_sha256: bundle.baseline.identitySha256,
    candidate_identity_sha256: bundle.candidate.identitySha256,
    input_sha256: bundle.caseInfo.inputSha256,
    all_outputs_validated: bundle.runs.every((r) => r.validated === true),
    harness_error: null,
  };
  await writeFile(
    join(dir, "identity-check.json"),
    `${JSON.stringify(identityCheck, null, 2)}\n`,
  );

  const observations = bundle.runs
    .filter((r) => r.phase === "measured")
    .map((r) => ({
      schema_version: "lean-profile-observation/v1",
      configuration: r.label,
      backend: r.backend,
      case_id: bundle.caseInfo.id,
      phase: r.phase,
      pass: r.pass,
      slot: r.slot,
      sequence: r.sequence,
      elapsed_ns: r.elapsed_ns,
      elapsed_ms: Number((r.elapsed_ns / 1e6).toFixed(4)),
      validated: r.validated,
      included: r.validated === true && r.status === "ok",
      output_sha256: r.output_sha256,
      capture_directory: dir,
    }));
  await writeFile(
    join(dir, "observations.jsonl"),
    `${observations.map((o) => JSON.stringify(o)).join("\n")}\n`,
  );

  await writeFile(join(dir, "compare.json"), `${JSON.stringify(bundle, null, 2)}\n`);
  return dir;
}

/**
 * Write parametric scalability sweep evidence:
 * - sweep.json
 * - sweep.md
 * - observations.jsonl
 */
export async function writeSweepBundle(outDir, bundle, markdownTable) {
  const dir = await ensureFreshOutDir(outDir);
  await writeFile(join(dir, "sweep.json"), `${JSON.stringify(bundle, null, 2)}\n`);
  await writeFile(join(dir, "sweep.md"), markdownTable);

  const obs = [];
  for (const row of bundle.measurements) {
    for (let i = 0; i < row.samplesNs.length; i += 1) {
      obs.push(
        JSON.stringify({
          schema_version: "lean-profile-observation/v1",
          configuration: row.backend,
          backend: row.backend,
          case_id: row.caseId,
          input_bytes: row.inputBytes,
          level: row.level,
          sample_index: i,
          elapsed_ns: row.samplesNs[i],
          elapsed_ms: Number((row.samplesNs[i] / 1e6).toFixed(4)),
          validated: row.parityPassed,
          included: row.parityPassed === true,
          output_sha256: row.outputSha256,
          capture_directory: dir,
        }),
      );
    }
  }
  await writeFile(join(dir, "observations.jsonl"), obs.length ? `${obs.join("\n")}\n` : "");
  return dir;
}

/**
 * Append a compact lean-profile-skill experiment-record JSONL line.
 */
export async function appendExperimentLedger(ledgerPath, record) {
  const resolved = resolve(ledgerPath);
  await mkdir(dirname(resolved), { recursive: true });
  const required = [
    "id",
    "status",
    "hypothesis",
    "representative_workload",
    "baseline",
    "candidate",
    "inputs",
    "measurement",
    "endpoint",
    "results",
    "correctness",
    "decision",
  ];
  for (const key of required) {
    if (record[key] === undefined) {
      throw new Error(`experiment ledger record missing required field: ${key}`);
    }
  }
  await appendFile(resolved, `${JSON.stringify(record)}\n`, "utf8");
  return resolved;
}
