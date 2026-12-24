import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { accessSync, constants, existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { delimiter, join } from "node:path";
import { performance } from "node:perf_hooks";

import { round } from "./stats.mjs";

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function which(cmd) {
  const pathEnv = process.env.PATH ?? "";
  for (const dir of pathEnv.split(delimiter)) {
    if (!dir) continue;
    const candidate = join(dir, cmd);
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      // keep searching
    }
  }
  return null;
}

/**
 * Parse `perf report --stdio --no-children --percent-limit 0.5` output into
 * structured top-N self symbol rows.
 */
export function parsePerfReportStdio(text, topN = 25) {
  const frames = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    // Typical format: " 12.34%  command  dso  [.] symbol_name"
    const match = trimmed.match(/^([0-9]+(?:\.[0-9]+)?)%\s+\S+\s+(\S+)\s+\[.\]\s+(.+)$/);
    if (!match) continue;
    frames.push({
      pct: Number(match[1]),
      dso: match[2],
      name: match[3].trim(),
    });
    if (frames.length >= topN) break;
  }
  return frames;
}

/**
 * Run isolated native CPU profiling with `perf` (default) or `samply --save-only`.
 */
export async function captureNativeProfile({
  outDir,
  command,
  args,
  cwd,
  profiler = "perf",
  frequencyHz = 999,
}) {
  const t0 = performance.now();
  if (profiler === "samply") {
    const samplyBin = which("samply");
    if (!samplyBin) throw new Error("samply binary not found in PATH");
    const profilePath = join(outDir, "samply-profile.json.gz");
    execFileSync(
      samplyBin,
      ["record", "--save-only", "--output", profilePath, "--", command, ...args],
      { cwd, stdio: "inherit" },
    );
    const elapsedMs = performance.now() - t0;
    const rawBytes = await readFile(profilePath);
    return {
      profiler: "samply",
      diagnosticOnly: true,
      elapsedMs: round(elapsedMs, 3),
      rawProfilePath: profilePath,
      rawProfileSha256: sha256(rawBytes),
      summary: {
        note: "Raw samply profile saved (--save-only); inspect with lean-profile-skill summarize_profile.py",
        topSelf: [],
      },
    };
  }

  const perfBin = which("perf");
  if (!perfBin) throw new Error("perf binary not found in PATH");
  const perfDataPath = join(outDir, "perf.data");
  const attempts = [
    { event: "cycles:u", callGraph: "dwarf", extraArgs: ["-g", "--call-graph", "dwarf"] },
    { event: "cpu-clock:u", callGraph: "fp", extraArgs: ["-g", "--call-graph", "fp"] },
    { event: "cpu-clock:u", callGraph: "none", extraArgs: [] },
  ];
  let chosen = null;
  let lastErr = null;
  for (const attempt of attempts) {
    try {
      execFileSync(
        perfBin,
        ["record", "-e", attempt.event, "-F", String(frequencyHz), ...attempt.extraArgs, "-o", perfDataPath, "--", command, ...args],
        { cwd, stdio: "inherit" },
      );
      chosen = attempt;
      break;
    } catch (err) {
      lastErr = err;
    }
  }
  if (!chosen) throw lastErr;
  const perfEvent = chosen.event;
  const callGraphMode = chosen.callGraph;
  const elapsedMs = performance.now() - t0;

  const reportText = execFileSync(
    perfBin,
    ["report", "--stdio", "--no-children", "--percent-limit", "0.5", "-i", perfDataPath],
    { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 },
  );
  const reportPath = join(outDir, "perf-report.txt");
  await writeFile(reportPath, reportText, "utf8");
  const topSelf = parsePerfReportStdio(reportText, 25);

  // If LEAN_PROFILE_SKILL_DIR is set and provides summarize_profile.py, run it non-fatally.
  let skillSummaryPath = null;
  const candidateSkillScript = process.env.LEAN_PROFILE_SKILL_DIR
    ? join(process.env.LEAN_PROFILE_SKILL_DIR, "scripts/summarize_profile.py")
    : null;
  if (candidateSkillScript && existsSync(candidateSkillScript)) {
    try {
      const skillOut = execFileSync(
        "python3",
        [candidateSkillScript, reportPath],
        { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
      );
      skillSummaryPath = join(outDir, "lean-profile-skill-summary.txt");
      await writeFile(skillSummaryPath, skillOut, "utf8");
    } catch {
      skillSummaryPath = null;
    }
  }

  return {
    profiler: "perf",
    perfEvent,
    callGraphMode,
    diagnosticOnly: true,
    frequencyHz,
    elapsedMs: round(elapsedMs, 3),
    rawProfilePath: perfDataPath,
    reportPath,
    skillSummaryPath,
    summary: {
      topSelf,
    },
  };
}
