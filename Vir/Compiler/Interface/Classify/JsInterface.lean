/-
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
-/

module

public import Lean.Attributes
public import Vir.Compiler.Interface.Classify.Error
import Lean.Compiler.LCNF.ToImpureType
import Vir.Compiler.InterfaceValidation

public section

open Lean

namespace Vir.Interface

structure JsInterfaceInfo where
  numParams : Nat
  constructors : Array Name
  label? : Option String := none
  replacement? : Option (Name × Name) := none
  deriving Inhabited

private def findViewReplacement? (env : Environment)
    (constructors : Array Name) : Option (Name × Name) :=
  constructors.findSome? fun ctor =>
    (Lean.Compiler.getImplementedBy? env ctor).map (ctor, ·)

initialize jsInterfaceAttrExt :
    PersistentEnvExtension (Name × JsInterfaceInfo) (Name × JsInterfaceInfo)
      (List Name × NameMap JsInterfaceInfo) ←
  registerPersistentEnvExtension {
    name := `vir_js_interface
    mkInitial := pure ([], {})
    addImportedFn := fun _ => pure ([], {})
    addEntryFn := fun (names, infos) (name, info) => (name :: names, infos.insert name info)
    -- Private views can occur in captured host signatures. Record replacements
    -- at export, when the complete environment of the defining module is visible.
    exportEntriesFnEx := fun env (_, infos) =>
      .uniform <| (infos.foldl (init := #[]) fun entries name info =>
        entries.push (name, {
          info with replacement? := findViewReplacement? env info.constructors }))
        |>.qsort (fun a b => Name.quickLt a.1 b.1)
  }

def jsInterfaceInfo? (env : Environment) (name : Name) : Option JsInterfaceInfo :=
  ParametricAttribute.getParamFromExt? jsInterfaceAttrExt false env name

/-- Check the current environment as well as replacements recorded by the defining module. -/
def jsInterfaceConstructorError? (env : Environment) (name : Name) :
    Option InterfaceClassifierError := do
  let info ← jsInterfaceInfo? env name
  let (ctor, replacement) ← info.replacement? <|> findViewReplacement? env info.constructors
  return .jsInterfaceConstructorReplacement ctor replacement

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
def validateJsInterfaceLayout (name : Name) : CoreM JsInterfaceInfo := withoutExporting do
  let env ← getEnv
  let some (.inductInfo info) := env.find? name
    | throwError "expected a structure with one constructor"
  let [ctor] := info.ctors
    | throwError "expected a structure with one constructor"
  let some structureInfo := getStructureInfo? env name
    | throwError "expected a non-recursive structure"
  if info.isRec then
    throwError "expected a non-recursive structure"
  let .sort level := info.type.getForallBody
    | throwError "JavaScript interfaces must be in Type 0"
  unless level.isEquiv (.succ .zero) do
    throwError "JavaScript interfaces must be in Type 0"
  if let some replacement := Lean.Compiler.getImplementedBy? env ctor then
    throwError ((InterfaceClassifierError.jsInterfaceConstructorReplacement ctor replacement).toMessageData)
  let layout ← Lean.Compiler.LCNF.getCtorLayout ctor
  unless layout.ctorInfo.size == 1 && layout.ctorInfo.usize == 0 &&
      layout.ctorInfo.ssize == 0 do
    throwError "expected exactly one runtime-relevant object field"
  let some trivial ← Lean.Compiler.LCNF.hasTrivialImpureStructure? name
    | throwError "the compiled structure must use its single field as its runtime representation"
  let some (.object ..) := layout.fieldInfo[trivial.fieldIdx]?
    | throwError "the compiled structure must use its object field as its runtime representation"
  let ctorInfo ← getConstInfoCtor ctor
  let parent? ← Meta.MetaM.run' <| Meta.forallTelescopeReducing ctorInfo.type fun binders _ => do
    let fields := binders[ctorInfo.numParams...*]
    for field in fields do
      if ← Meta.isProp (← Meta.inferType field) then
        throwError "Prop refinement fields are unsupported"
    let some field := fields.toArray[trivial.fieldIdx]?
      | throwError "the compiled structure field is missing from the constructor"
    let fieldType ← Vir.InterfaceValidation.reduceTypeAliases (fun head =>
      head == `Lean.Vir.JsHandle || (jsInterfaceInfo? env head).isSome) (← Meta.inferType field)
    if fieldType.isConstOf `Lean.Vir.JsHandle then
      return none
    let some (parent, _) := jsInterfaceForType? env fieldType
      | throwError "the runtime field must have type Lean.Vir.JsHandle or a registered @[vir_js_interface] type"
    return some parent
  -- The stored field can name a view outside `extends`. Include the registered
  -- structural parents too, even when Lean flattens a parent in a diamond.
  let parents := parent?.toArray ++ structureInfo.parentInfo.map (·.structName)
  let mut constructors := #[ctor]
  for parent in parents do
    let some parentInfo := jsInterfaceInfo? env parent | continue
    if let some error := jsInterfaceConstructorError? env parent then
      throwError error.toMessageData
    for parentCtor in parentInfo.constructors do
      unless constructors.contains parentCtor do
        constructors := constructors.push parentCtor
  return { numParams := info.numParams, constructors }

end Vir.Interface
