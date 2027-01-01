/- Copyright (c) 2026 Lean FRO LLC. Released under Apache 2.0 license. -/
module

import Vir

-- Private compiler dependencies may still supply IR for attribute handlers.
-- Only loading the umbrella's declarations into the client is a regression.
run_cmd do
  let env ← Lean.getEnv
  if env.header.modules.any (fun m => m.module == `Lean && m.hasData) then
    throwError "importing Vir loads the full Lean umbrella"

-- Importing the binding umbrella alone must leave the UI helpers opt-in.
open Lean.Vir in
example : True := by
  fail_if_success have _ := @UI.addDismissLayer
  fail_if_success have _ := @UI.React.useDismiss
  fail_if_success have _ := @UI.React.useLeanRef
  trivial
