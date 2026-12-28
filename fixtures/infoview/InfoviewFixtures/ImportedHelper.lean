/-
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
-/

module

import InfoviewFixtures.ImportedHelper.Internal

namespace InfoviewFixtures.ImportedHelper

private initialize helperTag : String ← pure "helper:"

@[noinline] public def helperSuffix (suffix : String) : String :=
  helperTag ++ suffix

-- Use a runtime argument so arity reduction cannot replace these named helpers
-- with compiler-generated wrappers. The smoke checks their imported ownership.
@[noinline] public def labelBefore (suffix : String) : String :=
  Internal.labelBefore () ++ suffix

@[noinline] public def labelAfter (suffix : String) : String :=
  Internal.labelAfter () ++ suffix

/-- Exposed root calling non-exposed public helpers in the same module backed by
both a current-module private initializer and a privately imported module's
initializer. -/
@[expose, noinline] public def exposedWithPrivate (suffix : String) : String :=
  labelBefore (":" ++ helperSuffix suffix)

end InfoviewFixtures.ImportedHelper
