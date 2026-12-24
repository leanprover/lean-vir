#!/usr/bin/env node
/*
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
*/

import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = fileURLToPath(new URL("../", import.meta.url));
const config = `${root}web/tsconfig.check.json`;
const marker = "// Types are checked by `npm run check:js-types`.\n";

const { config: json, error } = ts.readConfigFile(config, ts.sys.readFile);
if (error) throw new Error(ts.flattenDiagnosticMessageText(error.messageText, "\n"));
const { fileNames, options, errors } = ts.parseJsonConfigFileContent(json, ts.sys, `${root}web`);

// Turn the marker into `// @ts-check` in memory. The shipped files keep a
// neutral comment, so they never turn on checking in an SDK user's project.
let checked = 0;
const host = ts.createCompilerHost(options);
const readFile = host.readFile.bind(host);
host.readFile = (file) => {
  const text = readFile(file);
  if (!file.endsWith(".js") || !text?.includes(marker)) return text;
  checked++;
  return text.replace(marker, "// @ts-check\n");
};

const program = ts.createProgram(fileNames, options, host);
const diagnostics = [...errors, ...ts.getPreEmitDiagnostics(program)];
if (diagnostics.length) {
  process.stderr.write(ts.formatDiagnostics(diagnostics, {
    getCurrentDirectory: () => root, getCanonicalFileName: (name) => name, getNewLine: () => "\n",
  }));
  process.exitCode = 1;
} else if (checked === 0) {
  console.error("check:js-types found no marked files");
  process.exitCode = 1;
} else {
  console.log(`check:js-types ok (${checked} files)`);
}
