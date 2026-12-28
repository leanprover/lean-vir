/-
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
-/

-- Intentionally omits `module` to test non-`module` owner rejection.
namespace InfoviewFixtures.LegacyNonModule

@[noinline] def legacyGreeting (name : String) : String :=
  "legacy:" ++ name

end InfoviewFixtures.LegacyNonModule
