/-
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
-/

import Vir.Infoview

namespace SmokeImportedRootLean

def expect (label : String) (ok : Bool) : IO Unit := do
  unless ok do
    throw <| IO.userError s!"imported root smoke failed: {label}"

/-- Only this smoke creates a frontend; production RPC uses the environment
already prepared by the file worker. -/
unsafe def snapshotEnvironment (source contents : String) : IO Lean.Environment := do
  Lean.enableInitializersExecution
  let some env ← Lean.Elab.runFrontend contents
      (Lean.Elab.inServer.set (Lean.Elab.async.set ({} : Lean.Options) false) true)
      source `InfoviewSnapshotTest
    | throw <| IO.userError "snapshot frontend failed"
  return env

unsafe def runImportedCompiledRootSmoke : IO Unit := do
  let docA := "untitled:NonModuleA.lean"
  let docB := "untitled:NonModuleB.lean"
  let baseText :=
    "import InfoviewFixtures.ImportedHelper\n" ++
    "def localValue : String := \"plain\"\n" ++
    "def localWrapper (s : String) : String := InfoviewFixtures.ImportedHelper.labelBefore s\n"
  let editedText :=
    "import InfoviewFixtures.ImportedHelper\n" ++
    "import InfoviewFixtures.LegacyNonModule\n" ++
    "-- unrelated comment and proof\n" ++
    "def localValue : String := \"edited\"\n" ++
    "def localWrapper (s : String) : String := InfoviewFixtures.ImportedHelper.labelBefore (s ++ \"!\")\n" ++
    "example (n : Nat) : n = n := by rfl\n"
  let moduleText :=
    "module\npublic import InfoviewFixtures.ImportedHelper\npublic section\n"
  let envA ← snapshotEnvironment docA baseText
  let envB ← snapshotEnvironment docB editedText
  let envMod ← snapshotEnvironment "untitled:ModuleCaller.lean" moduleText
  expect "non-module caller has isModule = false" (!envA.header.isModule && !envB.header.isModule)
  expect "module caller has isModule = true" envMod.header.isModule

  -- Existing `prepareWidgetPackage` remains strictly module-only.
  for root in #[`localValue, `localWrapper, `InfoviewFixtures.ImportedHelper.labelBefore] do
    match ← Lean.Vir.Infoview.prepareWidgetPackage docA envA root with
    | .ok _ => throw <| IO.userError s!"prepareWidgetPackage unexpectedly accepted non-module root `{root}`"
    | .error _ => pure ()

  -- Opt-in `prepareImportedWidgetPackage` rejects local defs, local wrappers,
  -- private names, missing names, and legacy non-module owners.
  for (env, root, label) in #[
    (envA, `localValue, "local definition"),
    (envA, `localWrapper, "local wrapper"),
    (envA, `noSuchDeclaration, "missing declaration"),
    (envA, `InfoviewFixtures.ImportedHelper.labelBefore._boxed, "boxed companion name"),
    (envA, Lean.mkPrivateNameCore `InfoviewFixtures.ImportedHelper `InfoviewFixtures.ImportedHelper.helperTag,
      "private imported declaration"),
    (envB, `InfoviewFixtures.LegacyNonModule.legacyGreeting, "legacy non-module owner")
  ] do
    match ← Lean.Vir.Infoview.prepareImportedWidgetPackage env root with
    | .ok _ => throw <| IO.userError s!"prepareImportedWidgetPackage unexpectedly accepted {label} `{root}`"
    | .error error =>
        match error.diagnostics.toList with
        | [.snapshotPreparationError msg] =>
            expect s!"{label} rejection carries a non-empty structured diagnostic" (!msg.isEmpty)
        | _ => throw <| IO.userError s!"{label} rejection lost its structured input blocker"

  -- Missing/broken transitive artifact via `importArts` must fail closed with
  -- a structured `snapshotPreparationError`, not throw an uncaught `IO.Error`.
  -- Keep `Internal`'s exported `.olean` valid so `prepareImportedRootInput`
  -- succeeds and the failure occurs during `resolveInterfaceModuleClosure`.
  let internalOlean ← Lean.findOLean `InfoviewFixtures.ImportedHelper.Internal
  let badArts : Lean.NameMap Lean.ImportArtifacts :=
    ({} : Lean.NameMap Lean.ImportArtifacts).insert `InfoviewFixtures.ImportedHelper.Internal
      (.ofArrays #[#[internalOlean], #["/nonexistent/vir-missing-internal.ir"]])
  match ← Lean.Vir.Infoview.prepareImportedWidgetPackage envA
      `InfoviewFixtures.ImportedHelper.labelBefore badArts with
  | .ok _ =>
      throw <| IO.userError "prepareImportedWidgetPackage unexpectedly succeeded with missing transitive artifact"
  | .error error =>
      match error.diagnostics.toList with
      | [.snapshotPreparationError msg] =>
          expect "missing transitive artifact reports structured closure failure"
            (msg.startsWith "failed to resolve imported module closure")
      | _ => throw <| IO.userError "missing transitive artifact lost its structured input blocker"

  -- Stale on-disk artifact (pointing owner module at a different compiled module's
  -- artifacts via `importArts`) must fail closed with a structured owner mismatch.
  let staleOwnerArts : Lean.NameMap Lean.ImportArtifacts :=
    ({} : Lean.NameMap Lean.ImportArtifacts).insert `InfoviewFixtures.ImportedHelper
      (.ofArrays #[#[
        internalOlean,
        internalOlean.addExtension "server",
        internalOlean.addExtension "private"
      ]])
  match ← Lean.Vir.Infoview.prepareImportedWidgetPackage envA
      `InfoviewFixtures.ImportedHelper.labelBefore staleOwnerArts with
  | .ok _ =>
      throw <| IO.userError "prepareImportedWidgetPackage unexpectedly accepted stale on-disk owner"
  | .error error =>
      match error.diagnostics.toList with
      | [.snapshotPreparationError msg] =>
          expect "stale on-disk owner reports structured mismatch"
            (msg.startsWith "compiled module `InfoviewFixtures.ImportedHelper` on disk no longer owns")
      | _ => throw <| IO.userError "stale on-disk owner lost its structured input blocker"

  -- Positive path 1: non-exposed compiled-module root with privately imported initializer.
  let rootLabel := `InfoviewFixtures.ImportedHelper.labelBefore
  let (fpA, pkgA) ← IO.ofExcept <|
    (← Lean.Vir.Infoview.prepareImportedWidgetPackage envA rootLabel).mapError (·.report)
  let (fpB, pkgB) ← IO.ofExcept <|
    (← Lean.Vir.Infoview.prepareImportedWidgetPackage envB rootLabel).mapError (·.report)
  let (fpMod, pkgMod) ← IO.ofExcept <|
    (← Lean.Vir.Infoview.prepareImportedWidgetPackage envMod rootLabel).mapError (·.report)
  let bytesA ← IO.ofExcept <| Vir.GeneratePackage.emitPackage pkgA.closure pkgA.manifest
  let bytesB ← IO.ofExcept <| Vir.GeneratePackage.emitPackage pkgB.closure pkgB.manifest
  let bytesMod ← IO.ofExcept <| Vir.GeneratePackage.emitPackage pkgMod.closure pkgMod.manifest
  expect "unrelated non-module edits, legacy imports, and renames preserve fingerprint"
    (fpA == fpB && fpA == fpMod)
  expect "unrelated non-module edits, legacy imports, and renames preserve exact package bytes"
    (bytesA == bytesB && bytesA == bytesMod)
  expect "imported root manifest records owning compiled module provenance" <|
    pkgA.manifest.exports.any fun entry =>
      entry.entry == rootLabel && entry.source == "module InfoviewFixtures.ImportedHelper"
  expect "imported root closure contains no caller-document or unowned declarations" <|
    pkgA.closure.decls.all fun loaded =>
      loaded.module?.isSome && loaded.module? != some envA.mainModule
  expect "imported root closure resolves privately imported initializer global" <|
    pkgA.closure.initGlobals.any fun entry =>
      Lean.isPrivateName entry.name
  IO.FS.createDirAll "build/infoview-smoke"
  IO.FS.writeBinFile "build/infoview-smoke/imported-label.irpkg" bytesA

  -- Positive path 2: `@[expose]` compiled-module root calling both its own module's
  -- private initializer/helper and a privately imported module's initializer.
  let rootExposed := `InfoviewFixtures.ImportedHelper.exposedWithPrivate
  let (fpExpA, pkgExpA) ← IO.ofExcept <|
    (← Lean.Vir.Infoview.prepareImportedWidgetPackage envA rootExposed).mapError (·.report)
  let (fpExpB, pkgExpB) ← IO.ofExcept <|
    (← Lean.Vir.Infoview.prepareImportedWidgetPackage envB rootExposed).mapError (·.report)
  let bytesExpA ← IO.ofExcept <| Vir.GeneratePackage.emitPackage pkgExpA.closure pkgExpA.manifest
  let bytesExpB ← IO.ofExcept <| Vir.GeneratePackage.emitPackage pkgExpB.closure pkgExpB.manifest
  expect "exposed imported root preserves fingerprint and bytes across unrelated edits"
    (fpExpA == fpExpB && bytesExpA == bytesExpB)
  expect "exposed imported root includes both owner and privately imported initializers" <|
    pkgExpA.closure.initGlobals.size >= 2
  expect "exposed imported root closure resolves both owner and internal private helpers" <|
    pkgExpA.closure.decls.any (fun d => d.module? == some `InfoviewFixtures.ImportedHelper) &&
    pkgExpA.closure.decls.any (fun d => d.module? == some `InfoviewFixtures.ImportedHelper.Internal)
  IO.FS.writeBinFile "build/infoview-smoke/imported-exposed.irpkg" bytesExpA

  -- Positive path 3: imported compiled root carrying a private `@[vir_js]` host import
  -- from a non-module caller preserves the host import metadata.
  let envHost ← snapshotEnvironment "untitled:NonModuleHost.lean"
    "import InfoviewFixtures.PrivateHost\ndef localNoise : Nat := 1\n"
  expect "non-module host caller has isModule = false" (!envHost.header.isModule)
  let (_, pkgHost) ← IO.ofExcept <|
    (← Lean.Vir.Infoview.prepareImportedWidgetPackage envHost
      `InfoviewFixtures.PrivateHost.call).mapError (·.report)
  expect "imported compiled root retains private vir_js host import" <|
    pkgHost.manifest.hostImports.any fun entry =>
      entry.target == "react.useEffect" && Lean.isPrivateName entry.name

#eval show IO Unit from unsafe runImportedCompiledRootSmoke

end SmokeImportedRootLean
