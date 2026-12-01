/-
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
-/

module

meta import Vir.Attributes
public import Vir.Browser
public import fixtures.FormatPretty

open Lean.Vir Lean.Vir.Browser

@[vir_js "test.resources.hostLabel"]
public opaque Vir.Resources.Test.hostLabel : RuntimeM (Js String)

@[vir_export]
public def Vir.Resources.Test.readHostLabel : RuntimeM (Js String) :=
  Vir.Resources.Test.hostLabel

@[vir_export]
public def Vir.Resources.Test.readDocument : DomM (Js Document) :=
  Document.current

@[vir_export]
public def Vir.Resources.Test.prettyScore : Nat :=
  Vir.Fixtures.FormatPretty.formatPrettyScore

@[vir_export]
public def Vir.Resources.Test.leanError : IO Unit :=
  throw (IO.userError "resource recoverable error")

-- Startup markers remain callable exports, not an automatic creation action.
@[vir_startup]
public def Vir.Resources.Test.manualStartup : IO Unit :=
  throw (IO.userError "startup requires an explicit call")
