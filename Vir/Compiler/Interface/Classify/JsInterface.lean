/-
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
-/

module

public import Lean.Attributes
import Lean.Compiler.LCNF.ToImpureType
import Vir.Compiler.InterfaceValidation

public section

open Lean

namespace Vir.Interface

structure JsInterfaceInfo where
  numParams : Nat
  label? : Option String
  deriving Inhabited

initialize jsInterfaceAttrExt :
    PersistentEnvExtension (Name × JsInterfaceInfo) (Name × JsInterfaceInfo)
      (List Name × NameMap JsInterfaceInfo) ←
  registerParametricAttributeExt `vir_js_interface

def jsInterfaceInfo? (env : Environment) (name : Name) : Option JsInterfaceInfo :=
  ParametricAttribute.getParamFromExt? jsInterfaceAttrExt false env name

def jsInterfaceForType? (env : Environment) (type : Expr) : Option (Name × JsInterfaceInfo) := do
  let (name, args) := type.consumeMData.getAppFnArgs
  let info ← jsInterfaceInfo? env name
  guard (args.size == info.numParams)
  return (name, info)

/-- Check the compiled representation and the source fields independently.
The compiler can erase proofs, but arbitrary host handles cannot establish them.
Constructor parameters are erased. The sole stored field is either a raw handle
or a validated view, whose type arguments are themselves phantom. This also
admits standalone views of values such as JavaScript tokens and unions. -/
def validateJsInterfaceLayout (name : Name) : CoreM Nat := withoutExporting do
  let env ← getEnv
  let some (.inductInfo info) := env.find? name
    | throwError "expected a structure with one constructor"
  let [ctor] := info.ctors
    | throwError "expected a structure with one constructor"
  unless !info.isRec && (getStructureInfo? env name).isSome do
    throwError "expected a non-recursive structure"
  if (Lean.Compiler.getImplementedBy? env ctor).isSome then
    throwError "a JavaScript interface constructor cannot have a replacement implementation"
  let layout ← Lean.Compiler.LCNF.getCtorLayout ctor
  unless layout.ctorInfo.size == 1 && layout.ctorInfo.usize == 0 &&
      layout.ctorInfo.ssize == 0 do
    throwError "expected exactly one runtime-relevant object field"
  let some trivial ← Lean.Compiler.LCNF.hasTrivialImpureStructure? name
    | throwError "the compiled structure must use its single field as its runtime representation"
  let some (.object ..) := layout.fieldInfo[trivial.fieldIdx]?
    | throwError "the compiled structure must use its object field as its runtime representation"
  let ctorInfo ← getConstInfoCtor ctor
  Meta.MetaM.run' <| Meta.forallTelescopeReducing ctorInfo.type fun binders _ => do
    let fields := binders[ctorInfo.numParams...*]
    for field in fields do
      if ← Meta.isProp (← Meta.inferType field) then
        throwError "Prop refinement fields are unsupported"
    let some field := fields.toArray[trivial.fieldIdx]?
      | throwError "the compiled structure field is missing from the constructor"
    let fieldType ← Vir.InterfaceValidation.reduceTypeAliases (fun head =>
      head == `Lean.Vir.JsHandle || (jsInterfaceInfo? env head).isSome) (← Meta.inferType field)
    unless fieldType.isConstOf `Lean.Vir.JsHandle ||
        (jsInterfaceForType? env fieldType).isSome do
      throwError "the runtime field must have type Lean.Vir.JsHandle or a registered @[vir_js_interface] type"
  return info.numParams

end Vir.Interface
