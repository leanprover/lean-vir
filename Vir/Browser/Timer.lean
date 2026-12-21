/-
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
-/

module

public import Vir.Browser.Generated.Window
meta import Lean.Linter.Basic

public section

namespace Lean.Vir.Browser

namespace Timer

private def cancellation (signal : Option AbortSignal) : RuntimeM (Js.UndefinedOr AbortSignal) :=
  match signal with
  | none => Js.UndefinedOr.undefined
  | some value => pure (Js.UndefinedOr.ofJs value)

/-- Schedule a timeout. A supplied signal also cancels the pending timer.
An already aborted signal throws its reason before scheduling. Any
synchronous throw from the timer provider stops the Lean action.
`catch e : Lean.Vir.Js.Exception` cannot recover it. -/
@[inline] def setTimeout (callback : DomM Unit) (delayMs : Float)
    (signal : Option AbortSignal := none) : DomM Timeout := do
  Internal.setTimeout callback delayMs (← cancellation signal)

/-- Repeat until the signal aborts or the handle is cleared. In a React
effect, use `discard <| Timer.setInterval tick delay signal`. Without a
signal, keep the handle for `Timer.clearInterval`. An already aborted signal
throws its reason before scheduling. Any synchronous throw from the timer
provider stops the Lean action. `catch e : Lean.Vir.Js.Exception` cannot recover it. -/
@[inline] def setInterval (callback : DomM Unit) (delayMs : Float)
    (signal : Option AbortSignal := none) : DomM Interval := do
  Internal.setInterval callback delayMs (← cancellation signal)

end Timer

end Lean.Vir.Browser

/-! ## Lost interval handles -/

meta section

open Lean Elab Command Linter

register_option linter.vir.discardedInterval : Bool := {
  defValue := true
  descr := "warn when an interval handle is discarded without a signal while an AbortSignal is in scope"
}

namespace Lean.Vir.Browser.Timer

-- Match the elaborated operations, including `let _ ← ...` in do notation.
private def discardedInterval? (e : Expr) : Option Expr := do
  let discarded? := match_expr e with
    | Functor.discard _ _ _ action => some (action, none)
    | Bind.bind _ _ _ _ action k => some (action, some k)
    | _ => none
  let (timer, k?) ← discarded?
  guard <| timer.isAppOfArity ``setInterval 3 && timer.appArg!.isAppOf ``Option.none
  if let some k := k? then
    guard <| k.isLambda && !k.bindingBody!.hasLooseBVar 0
  return timer

-- A signal in scope is a reason to warn, never an implicit choice of owner.
-- Use the immediate discard or bind. Outer `do` and `set_option` nodes can
-- repeat its expression with a different source range and local options.
private def collectDiscarded (ctx : ContextInfo) (tree : InfoTree)
    (found : List (Syntax × Options)) : List (Syntax × Options) := Id.run do
  let .node (.ofTermInfo ti) _ := tree | return found
  unless ti.stx.isOfKind ``Lean.Parser.Term.app || ti.stx.isOfKind ``Lean.Parser.Term.doLetArrow do
    return found
  let some timer := discardedInterval? ti.expr | return found
  unless ti.lctx.any fun d =>
      (instantiateMVarsCore ctx.mctx d.type).1.consumeMData.isConstOf ``AbortSignal do
    return found
  let some source := tree.findInfo? (fun
    | .ofTermInfo i => i.expr == timer && i.stx.getKind == ``Lean.Parser.Term.app
    | _ => false) | return found
  let some pos := source.pos? | return found
  if found.any (·.1.getPos? == some pos) then return found
  return (source.stx, ctx.options) :: found

-- Avoid walking the elaboration tree of unrelated commands. Name resolution
-- and the decision to warn still use the actual constants above.
private def maySetInterval (cmd : Syntax) : CommandElabM Bool := do
  if (cmd.find? (· matches .ident _ _ (.str _ "setInterval") _)).isSome then return true
  return (← getOpenDecls).any fun
    | .explicit alias decl => decl == ``setInterval && cmd.hasIdent alias
    | _ => false

private def discardedIntervalLinter : Linter where
  run cmd := do
    unless (← getEnv).contains ``setInterval do return
    unless ← maySetInterval cmd do return
    if (← get).messages.hasErrors then return
    for tree in ← getInfoTrees do
      for (stx, opts) in (tree.foldInfoTree [] collectDiscarded).reverse do
        if getLinterValue linter.vir.discardedInterval (← opts.toLinterOptions) then
          logLint linter.vir.discardedInterval stx m!"This interval has no signal and its handle is discarded. \
            Pass an `AbortSignal` or keep the handle for `Timer.clearInterval`."

initialize addLinter discardedIntervalLinter

end Lean.Vir.Browser.Timer
end
