/-
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
-/
module

public import Vir.Compiler.Interface.Classify.Core
import Vir.Compiler.Interface.Classify.Reduce
public import Vir.Js.Types
public import Lean

public section
open Lean Elab
namespace Vir.Interface.JsonSafeDecoder

-- Check the complete domain before declaring the import. The runtime binds
-- packed layout capabilities against its own admitted descriptor.
private partial def requireDomain (type : InterfaceType) : CoreM Unit := do
  match type with
  | .unit | .nat | .int | .string | .bool | .uint8 | .uint16 | .uint32
  | .uint64 | .usize | .byteArray | .simpleEnum .. | .recursiveRef .. => pure ()
  | .array element => requireDomain element
  | .structure _ _ descriptor =>
      for field in descriptor.fields do requireDomain field.type
  | .customInductive _ _ constructors =>
      for ctor in constructors do
        for field in ctor.fields do requireDomain field.type
  | .libraryAdapter _ _ descriptor => requireDomain descriptor.wire
  | _ => throwError "unsupported JSON-safe decoder domain: {type.label}"

/-- Generate a named decoder for a closed type. Install it as a
`Js.FromJsonSafe` instance to use `Js.decode?`. The input is an already parsed
native JS value. Its type is materialized by the current runtime's codec. -/
def generate (name : Name) (type : Expr) : TermElabM Unit := do
  if (← getEnv).contains name then throwError "decoder declaration already exists: {name}"
  let type ← reduceConstructorFieldType type
  if type.hasLooseBVars || type.hasFVar || type.hasMVar then
    throwError "JSON-safe decoder requires a closed target type"
  unless ← Meta.isDefEq (← Meta.inferType type) (.sort (.succ .zero)) do
    throwError "JSON-safe decoder requires a Type-0 target"
  let model ← match ← interfaceType type with
    | .ok model => pure model
    | .error error => throwError error.toMessageData
  requireDomain model
  let typeSyntax ← Term.exprToSyntax type
  let declaration ← `(command|
    @[vir_js_explicit_conversion "js.jsonSafeV1.decode"]
    public opaque $(mkIdent <| `_root_ ++ name)
      (value : @& Lean.Vir.Js.Any) :
      Lean.Vir.RuntimeM (Except String $typeSyntax))
  let modifiers ← elabModifiers ⟨declaration.raw[0]⟩
  let view ← liftCommandElabM (Command.mkDefViewOfOpaque modifiers declaration.raw[1])
  Term.elabMutualDef #[] { header := "" } #[view]

end Vir.Interface.JsonSafeDecoder
