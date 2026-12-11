/*
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
*/

import { availableParallelism } from "node:os";
import { copyFile, mkdir, readFile } from "node:fs/promises";

import { validateFixtureManifest } from "../../fixtures/fixture-manifest.mjs";
import { repositoryRootUrl } from "../repository-paths.mjs";
import {
  packageSpecs,
  validateFixturePackageCoverage,
} from "./browser-package-config.mjs";
import { prepareVirIrpkgSync } from "./irpkg-generator.mjs";
import { runAsync } from "../process-utils.mjs";
import { elapsedSeconds, formatSeconds, timerStart } from "../timing-utils.mjs";
import {
  browserPackageJobs,
  planBrowserPackage,
  runBrowserPackagePlans,
  selectBrowserPackages,
} from "./browser-package-plan.mjs";

const root = repositoryRootUrl;
const manifestPath = new URL("fixtures/manifest.json", repositoryRootUrl);
const scriptStart = timerStart();
const args = parseArgs(process.argv.slice(2));

function usage() {
  return [
    "usage: node scripts/packages/generate-browser-package.mjs [--package <id-or-file>]... [--copy-public]",
    "",
    "When --package is omitted, all browser packages are generated.",
    "VIR_PACKAGE_JOBS limits the number of concurrent generators.",
  ].join("\n");
}

function parseArgs(argv) {
  const packages = new Set();
  let copyPublic = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      console.log(usage());
      process.exit(0);
    } else if (arg === "--copy-public") {
      copyPublic = true;
    } else if (arg === "--package") {
      const value = argv[i + 1];
      if (!value) {
        throw new Error("--package requires an id or file name");
      }
      packages.add(value);
      i += 1;
    } else if (arg.startsWith("--package=")) {
      packages.add(arg.slice("--package=".length));
    } else {
      throw new Error(`unknown argument: ${arg}\n${usage()}`);
    }
  }
  return { packages, copyPublic };
}

function packagePathFor(spec) {
  return `build/generated/${spec.file}`;
}

function publicPackagePathFor(spec) {
  return `web/public/${spec.file}`;
}

const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
const manifestFixtures = validateFixturePackageCoverage(
  validateFixtureManifest(manifest),
);
const plans = selectBrowserPackages(packageSpecs, args.packages).map(
  (spec) => ({
    spec,
    ...planBrowserPackage(spec, manifestFixtures),
  }),
);

const jobs = Math.min(plans.length, browserPackageJobs(
  process.env.VIR_PACKAGE_JOBS, availableParallelism(), process.availableMemory(),
));

const lakeTargets = [
  ...new Set(plans.flatMap(({ spec }) => spec.lakeTargets ?? [])),
];
const generator = prepareVirIrpkgSync({
  lakeTargets,
  modules: plans.flatMap((plan) => plan.modules),
});
if (!generator.ok) {
  process.exit(generator.status);
}

await mkdir(new URL("build/generated/", repositoryRootUrl), {
  recursive: true,
});
if (args.copyPublic) {
  await mkdir(new URL("web/public/", repositoryRootUrl), { recursive: true });
}

const packagesStart = timerStart();
const results = await runBrowserPackagePlans(plans, jobs, async ({ spec, targetArgs }) => {
  const packagePath = packagePathFor(spec);
  const reportPath = spec.report ?? packagePath.replace(/\.irpkg$/, ".report.md");
  const started = timerStart();
  const result = await runAsync(
    generator.path,
    [packagePath, reportPath, ...generator.setupArgs, ...targetArgs],
    { cwd: root, env: generator.env, capture: true },
  );
  return { ...result, spec, seconds: elapsedSeconds(started) };
});
const packagesSeconds = elapsedSeconds(packagesStart);

// Report each generator as a unit. Only copy a successful batch to the site.
for (const result of results) {
  if (!result) continue;
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
}
const failure = results.find((result) => result && !result.ok);
if (failure) {
  process.exitCode = failure.status ?? 1;
} else {
  if (args.copyPublic) {
    for (const { spec } of results) {
      await copyFile(
        new URL(packagePathFor(spec), root),
        new URL(publicPackagePathFor(spec), root),
      );
    }
  }
  const packageSummary = results
    .map(({ spec, seconds }) => `${spec.id}=${formatSeconds(seconds)}s`)
    .join(", ");
  console.log(
    `browser package timing: acquisition=${formatSeconds(generator.generatorSeconds)}s packages=${formatSeconds(packagesSeconds)}s ` +
      `total=${formatSeconds(elapsedSeconds(scriptStart))}s jobs=${jobs}`,
  );
  console.log(`browser package files: ${packageSummary}`);
}
