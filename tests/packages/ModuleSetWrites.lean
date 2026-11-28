/- Copyright (c) 2026 Lean FRO LLC. Released under Apache 2.0. -/
module

import Vir.GeneratePackage
public meta import Vir.GeneratePackage

meta section
open Lean Vir.GeneratePackage

public unsafe def main (args : List String) : IO Unit := do
  let [mode, directory] := args | throw <| IO.userError "expected mode and output directory"
  let directory := System.FilePath.mk directory
  if mode == "atomic" then
    writeTextFile (directory / "text") "after"
    writeBinFile (directory / "binary") "after".toUTF8
    return
  initSearchPath (← getBuildDir)
  let root := `ModuleSetFixture.Root
  let rootPath := if mode == "portable" then "nested\\root.irpkg" else "nested/root.irpkg"
  let shardPath := if mode == "portable" then "nested\\shards" else if mode == "shared" then "nested" else "nested/shards"
  let result ← runModuleSet #[{ origin := .module root, mode := .marked }] root
    (directory / "nested" / "root.irpkg") (directory / "set.json")
    (if mode == "shared" then directory / "nested" else directory / "nested" / "shards") rootPath shardPath
    (directory / "report.md")
    (requiredExports := if mode == "failure" then #[`Missing.required] else #[])
  match result with
  | .ok _ => pure ()
  | .error code => throw <| IO.userError s!"module-set generation failed: {code}"
