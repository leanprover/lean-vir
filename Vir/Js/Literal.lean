/-
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
-/

module

public import Vir.Js.Generated
public meta import Lean.Elab.Command
public meta import Lean.Elab.Term
public meta import Lean.EnvExtension
public meta import Lean.Data.EditDistance
public meta import Lean.Data.Json
public meta import Vir.Host
public meta import Vir.Compiler.Interface.Classify.Reduce

public section

/-!
JavaScript literals. `js%{ ... }` creates one ordinary JavaScript object each time it
runs. The expected type decides what it may contain: a type declared with `js_object`
has a table of properties, which the literal is checked against, and `Js.Object` is
open, so its names are not checked.
-/

namespace Lean.Vir.Js

/-- A JavaScript string literal. It is a plain `Js.String`, converted the first time it
is used and then kept. -/
scoped macro:max "js#" value:str : term => `(Lean.Vir.JsValue.literal $value)

/-- Native template interpolation: embedded Js values undergo JavaScript ToString
left-to-right, once each. Literal syntax uses Lean's interpolation escapes. -/
scoped syntax:max "js#!" interpolatedStr(term) : term

macro_rules
  | `(js#! $text:interpolatedStr) => do
    let mut result ← `(pure (Lean.Vir.JsValue.literal ""))
    let mut started := false
    for chunk in text.raw.getArgs do
      match chunk.isInterpolatedStrLit? with
      | some literal =>
          if literal.isEmpty then continue
          let literal ← `(Lean.Vir.JsValue.literal $(Lean.quote literal))
          if !started then
            result ← `(pure $literal)
          else
            result ← `(do
              let text ← ($result)
              Lean.Vir.Js.String.concat text $literal)
          started := true
      | none =>
          let value : Lean.TSyntax `term := ⟨chunk⟩
          result ← `(do
            let text ← ($result)
            Lean.Vir.Js.String.interpolate text $value)
          started := true
    return result

/-- Binds the two native tuple entries, evaluating the source once and projecting
indices 0 then 1. This is indexed projection, not JavaScript iterator destructuring. -/
scoped macro "js#let" "(" first:ident "," second:ident ")" " ← " value:term : doElem =>
  `(doElem| do
    let tuple ← ($value)
    let $first ← Lean.Vir.Js.Tuple2.first tuple
    let $second ← Lean.Vir.Js.Tuple2.second tuple)

scoped macro "js#let" "(" first:ident "," second:ident ")" " := " value:term : doElem =>
  `(doElem| js#let ($first, $second) ← pure $value)

/-- How a value written in an object literal becomes a JavaScript property. `view` is
the type of the stored value, which reading the property gives back. Every instance must
cost O(1): JavaScript values are stored as they are, and text needs an explicit
`Js.String`. -/
class Property (α : Type) (view : outParam Type) where
  toProperty : α → RuntimeM view

@[inline] instance [JsHandleView α] : Property α α := ⟨fun value => pure value⟩
@[inline] instance : Property Bool (Js Bool) := ⟨JsValue.ofBool⟩
-- The default, so that `count := 1` works in an open object.
@[default_instance high, inline] instance : Property Float (Js Float) := ⟨JsValue.ofFloat⟩

/-- The value to store for a property. -/
@[inline] def Property.Internal.write {α view : Type} [Property α view] [JsHandleView view] (value : α) :
    RuntimeM Js.Any := do
  return Js.erase (← Property.toProperty value)

/-- A property that is always present. -/
@[inline] def Property.Internal.read (α : Type) {view : Type} [Property α view] [JsHandleView view]
    (object : Js.Object) (name : _root_.String) : RuntimeM view := do
  return JsHandleView.unsafeCast (← Js.Object.get object (JsValue.literal name))

/-- A property that may be absent, which JavaScript reads as `undefined`. -/
@[inline] def Property.Internal.read? (α : Type) {view : Type} [Property α view] [JsHandleView view]
    (object : Js.Object) (name : _root_.String) : RuntimeM (Js.UndefinedOr view) := do
  return JsHandleView.unsafeCast (← Js.Object.get object (JsValue.literal name))

/-- One property of a type declared with `js_object`. `type` abstracts the parameters
of the object type. A name that ends in `*` stands for every name with that prefix. -/
meta structure PropertyInfo where
  name : _root_.String
  type : Lean.Expr
  optional : _root_.Bool
  deriving Inhabited

meta initialize objectTableExt : Lean.MapDeclarationExtension (_root_.Array PropertyInfo) ←
  Lean.mkMapDeclarationExtension

/-- The properties of an object type, with its parameters filled in. -/
meta def objectTable? (type : Lean.Expr) : Lean.MetaM (Option (Lean.Name × _root_.Array PropertyInfo)) := do
  let type ← Lean.Meta.whnfR (← Lean.instantiateMVars type)
  let .const name _ := type.getAppFn | return none
  let some table := objectTableExt.find? (← Lean.getEnv) name | return none
  return some (name, table.map fun info => { info with type := info.type.beta type.getAppArgs })

/-- Whether `general` applies to every name that `specific` stands for. A name that ends
in `*` stands for all names with that prefix. -/
meta def nameCovers (general specific : _root_.String) : _root_.Bool :=
  let stem (name : _root_.String) := if name.endsWith "*" then (name.dropEnd 1).toString else name
  general == specific || (general.endsWith "*" && (stem specific).startsWith (stem general))

/-- Whether one property can have both names. -/
meta def namesOverlap (left right : _root_.String) : _root_.Bool :=
  nameCovers left right || nameCovers right left

/-- The declaration that applies to `name`: its own, or the longest matching `*` name. -/
meta def findProperty? (table : _root_.Array PropertyInfo) (name : _root_.String) : Option PropertyInfo :=
  table.find? (·.name == name) <|> table.foldl (init := none) fun best? info =>
    if nameCovers info.name name && best?.all (·.name.length < info.name.length) then some info else best?

/-- Whether a property of type `source` can be read as `target`. Every JavaScript value
is a `Js.Any`. -/
meta def propertyFits (source target : Lean.Expr) : Lean.MetaM _root_.Bool := do
  return (← Lean.Meta.whnfR target).isConstOf ``Js.Any || (← Lean.Meta.isDefEq source target)

/-- The declaration that carries an object type's property names for the editor. Lean's
field completion only knows structures, so the names are registered as one, without the
cost of declaring a structure with that many fields. -/
meta def completionName (type : Lean.Name) : Lean.Name := type ++ `_properties

/-- Offers the properties of `type` while `stx` is being typed. -/
meta def addPropertyCompletion (stx : Lean.Syntax) (typed? : Option _root_.String) (type : Lean.Name) :
    Lean.Elab.Term.TermElabM Unit := do
  Lean.Elab.addCompletionInfo <|
    .fieldId stx (typed?.map .mkSimple) (← Lean.getLCtx) (completionName type)

/-- Offers the properties of `type` in the white space between two positions. Lean
looks for completions on one line at a time. -/
meta def addGapCompletion (start stop : _root_.String.Pos.Raw) (type : Lean.Name) :
    Lean.Elab.Term.TermElabM Unit := do
  let map ← Lean.getFileMap
  let first := (map.toPosition start).line
  let last := (map.toPosition stop).line
  for line in [first:last + 1] do
    let from_ := if line == first then start else map.ofPosition ⟨line, 0⟩
    let to := if line == last then stop else ⟨(map.ofPosition ⟨line + 1, 0⟩).byteIdx - 1⟩
    addPropertyCompletion (.atom (.synthetic from_ to true) "") none type

syntax jsObjectField := ppLine (ident <|> str) (noWs "?")? " : " term

/-- Declares the type of a JavaScript object, like a TypeScript `interface`:

```
js_object LabelProps where
  title : Js.String
  highlight? : Bool
  "data-*" : Js.String
```

A `?` after a name makes the property optional, as in `highlight?` or `"aria-label"?`. A value of this type is the JavaScript
object itself. Create one with `js%{ title := text }` and read it with `props.title`. -/
syntax (name := jsObjectCmd) (docComment)? (Lean.Parser.Command.visibility)? "js_object " ident (ppSpace bracketedBinder)*
  (" extends " term)? " where" manyIndent(jsObjectField) : command

meta initialize accessorsOption : Lean.Option _root_.Bool ←
  Lean.Option.register `js_object.accessors {
    defValue := true
    descr := "define a reading function for every property of a `js_object`" }

private meta def propertyName (stx : Lean.Syntax) : Lean.Elab.Term.TermElabM _root_.String := do
  match stx.isStrLit? with
  | some name => return name
  | none =>
    let .str .anonymous name := stx.getId.eraseMacroScopes |
      throwErrorAt stx "expected a single property name"
    return name

/-- The name in a declaration, and whether the property is optional. A `?` inside quotes
belongs to the name. -/
private meta def fieldName (field : Lean.Syntax) : Lean.Elab.Term.TermElabM (_root_.String × _root_.Bool) := do
  let name ← propertyName field[0]
  if field[0].isIdent && name.endsWith "?" then return ((name.dropEnd 1).toString, true)
  return (name, !field[1].isNone || name.endsWith "*")

/-- Names that every object type already defines in Lean, besides `to` and its parent's name. -/
private meta def reservedAccessors : _root_.Array _root_.String :=
  #["handle", "mk", "unsafeFromHandle", "_properties"]

/-- The declared type of a property of an object type. -/
syntax (name := propertyType) "vir_js_property_type% " term:max str : term

open Lean Elab Term in
@[term_elab propertyType] meta def elabPropertyType : TermElab := fun stx _ => do
  let `(vir_js_property_type% $object $name) := stx | throwUnsupportedSyntax
  let some (_, table) ← objectTable? (← elabType object) | throwUnsupportedSyntax
  let some info := findProperty? table name.getString | throwUnsupportedSyntax
  return info.type

open Lean Elab Command in
/-- Elaborates a generated command, and stops at the first one with an error: the rest
would repeat it, and Lean panics if a name is registered twice. -/
private meta def elabGenerated (command : Syntax) : CommandElabM Unit := do
  let before := (← get).messages
  modify fun s => { s with messages := {} }
  let mut failed := true
  try
    elabCommand command
    failed := (← get).messages.hasErrors
  finally
    modify fun s => { s with messages := before ++ s.messages }
  if failed then throwAbortCommand

open Lean Elab Command in
@[command_elab jsObjectCmd] meta def elabJsObject : CommandElab := fun stx => do
  let `($[$doc?:docComment]? $[$vis?:visibility]? js_object $name $params* $[extends $parent?]? where $[$fields:jsObjectField]*) := stx
    | throwUnsupportedSyntax
  let parent ← match parent? with | some parent => pure parent | none => `(Lean.Vir.Js.Object)
  let args := (← params.mapM fun param => match param with
    | `(bracketedBinder| ($ids* : $_)) => pure (ids.map fun id => (⟨id⟩ : Lean.Term))
    | _ => throwErrorAt param "`js_object` parameters are written `(name : type)`").flatten
  let implicits ← params.mapM fun param => match param with
    | `(bracketedBinder| ($ids* : $type)) => `(bracketedBinder| {$ids* : $type})
    | _ => throwUnsupportedSyntax
  if let some parentStx := parent? then
    liftTermElabM <| Term.elabBinders params fun _ => do
      let type ← Term.elabType parentStx
      unless (← Meta.whnfR type).isConstOf ``Js.Object || (← objectTable? type).isSome do
        throwErrorAt parentStx "`{type}` is not an object type. Declare it with `js_object`, or extend `Js.Object`"
  if name.getId.hasMacroScopes then
    throwErrorAt name "a macro that declares a `js_object` needs a fixed name, such as `$(mkIdent `Options)`"
  -- The full name, as another `T` can be in scope, or a property can be called like its type.
  let currNamespace ← getCurrNamespace
  let fullName := if name.getId.getRoot == `_root_ then name
    else mkIdentFrom name (`_root_ ++ currNamespace ++ name.getId)
  let self ← `($fullName $args*)
  let sub (suffix : Name) := mkIdentFrom name (fullName.getId ++ suffix)
  let ofHandle := sub `unsafeFromHandle
  -- The constructor of a private structure is private already.
  if vis?.any (·.raw.isOfKind ``Parser.Command.private) then
    elabGenerated (← `($[$doc?:docComment]? @[vir_js_interface] $[$vis?:visibility]? structure $name $params* extends $parent:term where
      mk ::))
  else
    elabGenerated (← `($[$doc?:docComment]? @[vir_js_interface] $[$vis?:visibility]? structure $name $params* extends $parent:term where
      private mk ::))
  elabGenerated (← `(@[inline] $[$vis?:visibility]? def $ofHandle $implicits* (handle : Lean.Vir.JsHandle) : $self :=
    ⟨Lean.Vir.JsHandleView.unsafeFromHandle handle⟩))
  elabGenerated (← `(@[inline] $[$vis?:visibility]? instance $implicits:bracketedBinder* : Lean.Vir.JsHandleView $self where
    toHandle value := value.handle
    unsafeFromHandle := $ofHandle))
  elabGenerated (← `(@[inline] $[$vis?:visibility]? instance $implicits:bracketedBinder* : CoeOut $self $parent :=
    ⟨fun value => Lean.Vir.JsHandleView.unsafeCast value⟩))
  if parent?.isSome then
    elabGenerated (← `($[$vis?:visibility]? instance $implicits:bracketedBinder* : Lean.Vir.Js.Extends $self $parent :=
      Lean.Vir.Js.Extends.unsafeIntro))
  let declName ← liftTermElabM <| realizeGlobalConstNoOverloadWithInfo fullName
  let table ← liftTermElabM <| Term.elabBinders params fun xs => do
    let mut table : _root_.Array PropertyInfo := #[]
    if let some (_, inherited) ← objectTable? (← Term.elabType parent) then
      table ← inherited.mapM fun info => return { info with type := ← Meta.mkLambdaFVars xs info.type }
    let mut declared : _root_.Array _root_.String := #[]
    for field in fields do
      let nameStx := field.raw[0]
      let type : Lean.Term := ⟨field.raw[3]⟩
      let (text, optional) ← fieldName field
      if declared.contains text then throwErrorAt nameStx "property `{text}` is declared twice"
      declared := declared.push text
      if text == "__proto__" then throwErrorAt nameStx "`__proto__` cannot be a property"
      let type ← Term.elabType type
      Term.synthesizeSyntheticMVarsNoPostponing
      let type ← instantiateMVars type
      if type.hasExprMVar then throwErrorAt field.raw[3] "write the whole type of `{text}`, without `_`"
      if let .error error ← (Vir.Interface.resourceInterfaceType? (← getEnv) (← Meta.whnf type)).run then
        throwErrorAt nameStx "property `{text}`: {error.toMessageData}"
      unless type.hasFVar do
        let view ← Meta.mkFreshExprMVar (mkSort 1)
        unless (← Meta.trySynthInstance (← Meta.mkAppM ``Property #[type, view])) matches .some _ do
          throwErrorAt nameStx "property `{text}` cannot have type `{type}`: it is not a JavaScript type, \
            and has no `Js.Property` instance"
      -- The object is also a value of its parent, and a name can match a `*` property, so
      -- the type of the more specific name must fit the other one.
      for old in table do
        if namesOverlap old.name text then
          let expected := old.type.beta xs
          unless ← if nameCovers old.name text then propertyFits type expected else propertyFits expected type do
            throwErrorAt nameStx "property `{text}` has type `{type}`, but the object already has `{old.name} : {expected}`"
          if old.name == text && optional && !old.optional then
            throwErrorAt nameStx "property `{text}` is required by the parent type"
      let info : PropertyInfo := { name := text, type := ← Meta.mkLambdaFVars xs type, optional }
      table := if table.any (·.name == text) then table.map fun old => if old.name == text then info else old
        else table.push info
    return table
  modifyEnv (objectTableExt.insert · declName table)
  let names := sub `_properties
  elabGenerated (← `($[$vis?:visibility]? meta def $names : Unit := ()))
  modifyEnv (registerStructure · {
    structName := completionName declName
    fields := table.filterMap fun info => if info.name.endsWith "*" then none else some {
      fieldName := .mkSimple info.name, projFn := completionName declName
      subobject? := none, binderInfo := .default } })
  if accessorsOption.get (← getOptions) then
    let parentName ← liftTermElabM <| Term.elabBinders params fun _ => do
      return (← Meta.whnfR (← Term.elabType parent)).getAppFn.constName
    let reserved := reservedAccessors.push s!"to{parentName.getString!}"
    for field in fields do
      let nameStx := field.raw[0]
      let (text, optional) ← liftTermElabM <| fieldName field
      if text.endsWith "*" then continue
      if reserved.contains text then
        throwErrorAt nameStx "Lean uses `{name}.{text}` for the object itself. Write \
          `set_option js_object.accessors false in` before `js_object`, and read properties with `Js.Object.get`"
      let accessor := mkIdentFrom nameStx (fullName.getId ++ .str .anonymous text)
      -- Not the type as written: inside `T.name`, names from `T` would come first.
      let type ← `(vir_js_property_type% $self $(quote text))
      -- `undefined` already covers absence in a property that allows it.
      let optional := optional && !(← liftTermElabM <| Term.elabBinders params fun _ => do
        let some (_, table) ← objectTable? (← Term.elabType self) | return false
        let some info := findProperty? table text | return false
        return (← Meta.whnfR info.type).isAppOfArity ``Js.UndefinedOr 1)
      let read ← if optional then `(Lean.Vir.Js.Property.Internal.read?) else `(Lean.Vir.Js.Property.Internal.read)
      -- A property may have a parameter's type, whose view is only known at the use.
      let views ← if params.isEmpty then pure #[] else pure #[
        ← `(bracketedBinder| {view : Type}), ← `(bracketedBinder| [Lean.Vir.Js.Property $type view]),
        ← `(bracketedBinder| [Lean.Vir.JsHandleView view])]
      elabGenerated (← `(@[inline] $[$vis?:visibility]? def $accessor $implicits* $views* (object : $self) :=
        $read $type (Lean.Vir.JsHandleView.unsafeCast object) $(quote text)))

declare_syntax_cat jsEntry
syntax (name := jsSpread) "..." term:max : jsEntry
syntax (name := jsNamed) (ident <|> str) (noWs "?")? (" := " term)? : jsEntry
syntax (name := jsWhen) "if " term " then " "{" jsEntry,*,? "}" : jsEntry

/-- The entries of a literal. The node has the kind of a `do` sequence, since Lean leaves
a `←` inside one where it is. Otherwise a surrounding `do` block would run it before the
literal: also when its `if` does not hold, and before an earlier `...`. -/
meta def literalEntries : Lean.Parser.Parser :=
  Lean.Parser.node ``Lean.Parser.Term.doSeqBracketed
    (Lean.Parser.sepBy (Lean.Parser.categoryParser `jsEntry 0) ","
      (Lean.Parser.symbol ", ") (allowTrailingSep := true))

/-- Creates one JavaScript object each time it runs. The expected type says which
properties it takes:

* `name := value` sets a property, and `name` alone is `name := name`.
* `name? := value` takes an `Option` and leaves the property out for `none`; `name?` alone is
  `name? := name?`.
* `"data-name"? := value` is the same for a quoted name.
* `if condition then { ... }` adds properties only when the condition holds, and runs
  their values only then.
* `...base` copies the properties of `base`, which may be an `Option`: `none` adds nothing.

With the type `Js.Object`, or `Js.Any`, the object is open: its names are not checked. -/
scoped syntax (name := objectLiteral) "js%{" literalEntries "}" : term

/-- Lowers a literal that is written directly as a value. A text literal is a JavaScript
string here, as in TypeScript. Other expressions stay as they are, so Lean text held in a
variable still needs `String.toJs`. -/
meta partial def liftConstructionString (value : Lean.TSyntax `term) :
    Lean.MacroM (Lean.TSyntax `term) :=
  if value.raw.isOfKind ``objectLiteral then `(← $value:term) else match value with
  | `($literal:str) => `(Lean.Vir.JsValue.literal $literal)
  | `(js#! $text:interpolatedStr) => `(← js#! $text)
  | `(($inner:term)) => liftConstructionString inner
  | _ => pure value

/-- Whether a value is written as an object literal. -/
private meta partial def isObjectLiteral (value : Lean.Syntax) : _root_.Bool :=
  value.isOfKind ``objectLiteral || (value.isOfKind ``Lean.Parser.Term.paren && isObjectLiteral value[1])

/-- The names a literal may use, for an error message. -/
meta def suggestProperty (table : _root_.Array PropertyInfo) (name : _root_.String) : Lean.MessageData := Id.run do
  let near := table.filterMap fun info =>
    (Lean.EditDistance.levenshtein info.name name 3).map (·, info.name)
  let some (_, best) := near.foldl (init := (none : Option (Nat × _root_.String))) fun best next =>
    if best.all (next.1 < ·.1) then some next else best | return ""
  return m!". Did you mean `{best}`?"

/-- The object type a literal is checked against, or `none` for an open object. -/
private meta abbrev ObjectType := Option (Lean.Name × _root_.Array PropertyInfo)

/-- The values of a literal with properties that may be left out. `present` has a bit
for each condition that held. -/
structure Construction.Fields where
  values : _root_.Array Js.Any
  present : UInt32 := 0

@[inline] def Construction.Fields.always (fields : Construction.Fields) (value : Js.Any) : Construction.Fields :=
  { fields with values := fields.values.push value }

@[inline] def Construction.Fields.optional (fields : Construction.Fields) (bit : UInt32) :
    Option Js.Any → Construction.Fields
  | some value => { values := fields.values.push value, present := fields.present ||| bit }
  | none => fields

@[inline] def Construction.Fields.group (fields : Construction.Fields) (bit : UInt32) :
    Option Construction.Fields → Construction.Fields
  | some inner =>
    { values := fields.values ++ inner.values, present := fields.present ||| inner.present ||| bit }
  | none => fields

/-- What `...value` accepts: an object, or one that may be missing, which adds nothing. -/
class Construction.Spread (α : Type) where
  spread : Js.Object → α → RuntimeM Unit

@[inline] instance [JsHandleView α] : Construction.Spread α :=
  ⟨fun object source => Construction.spread object (JsHandleView.unsafeCast source)⟩
@[inline] instance [Construction.Spread α] : Construction.Spread (Option α) :=
  ⟨fun object source? => match source? with
    | some source => Construction.Spread.spread object source
    | none => pure ()⟩

/-- The constant that names the properties of one host call, in order. A property with
a slot is present only when that bit is set. -/
meta def layoutConstant (names : _root_.Array (_root_.String × Option Nat)) : _root_.String :=
  (Lean.Json.arr <| names.map fun (name, slot?) =>
    .arr (#[.str name] ++ (slot?.map (fun slot => (slot : Lean.Json))).toArray)).compress

private meta inductive FieldTerm where
  | always (value : Lean.Term)
  | optional (slot : Nat) (value : Lean.Term)
  | group (slot : Nat) (fields : Lean.Term)

/-- Properties that one host call defines. -/
private meta structure Run where
  names : _root_.Array (_root_.String × Option Nat) := #[]
  fields : _root_.Array FieldTerm := #[]
  slots : Nat := 0

private meta structure LiteralState where
  statements : _root_.Array (Lean.TSyntax `doElem) := #[]
  run : Run := {}
  /-- Whether the statements already create the object. -/
  created : _root_.Bool := false
  /-- The objects copied with `...`. -/
  sources : _root_.Array Lean.Ident := #[]
  /-- Names given so far, also inside a condition. -/
  seen : _root_.Array _root_.String := #[]
  /-- Names that are certainly present. -/
  present : _root_.Array _root_.String := #[]

private meta def slotBit (slot : Nat) : Lean.Term := Lean.quote (2 ^ slot)

private meta def fieldsTerm (fields : _root_.Array FieldTerm) : Lean.Elab.Term.TermElabM Lean.Term := do
  let leading := fields.takeWhile (· matches .always _)
  let values := leading.filterMap fun | .always value => some value | _ => none
  let start ← `(Lean.Vir.Js.Construction.Fields.mk #[$values,*] 0)
  (fields.extract leading.size fields.size).foldlM (init := start) fun all field => match field with
    | .always value => `(Lean.Vir.Js.Construction.Fields.always $all $value)
    | .optional slot value => `(Lean.Vir.Js.Construction.Fields.optional $all $(slotBit slot) $value)
    | .group slot fields => `(Lean.Vir.Js.Construction.Fields.group $all $(slotBit slot) $fields)

/-- The host call for a run whose values are already in variables. -/
private meta def Run.create (run : Run) : Lean.Elab.Term.TermElabM Lean.Term := do
  let layout ← `(Lean.Vir.JsValue.literal $(Lean.quote (layoutConstant run.names)))
  if run.slots == 0 then
    let values := run.fields.filterMap fun | .always value => some value | _ => none
    `(Lean.Vir.Js.Construction.objectFromLayout ($layout, #[$values,*], 0))
  else
    `((fun fields : Lean.Vir.Js.Construction.Fields =>
      Lean.Vir.Js.Construction.objectFromLayout ($layout, fields.values, fields.present))
        $(← fieldsTerm run.fields))

/-- Ends the run: the statements that follow see the object with its properties. -/
private meta def finishRun (object : Lean.Ident) (always := false) :
    StateT LiteralState Lean.Elab.Term.TermElabM Unit := do
  let state ← get
  if state.run.fields.isEmpty && (state.created || !always) then return
  let call ← if state.run.fields.isEmpty then `(Lean.Vir.Js.Object.empty) else state.run.create
  let statement ← if state.created then
      `(doElem| Lean.Vir.Js.Construction.spread $object (← $call:term))
    else `(doElem| let $object:ident : Lean.Vir.Js.Object ← $call:term)
  set { state with statements := state.statements.push statement, run := {}, created := true }

open Lean Elab Term Meta in
/-- Offers property names wherever a name can be written, before any error is reported. -/
private meta partial def completeEntries (type : Name) (opening list closing : Syntax) : TermElabM Unit := do
  let mut start? := opening.getTailPos?
  for item in list.getArgs do
    if item.isAtom then
      start? := item.getTailPos?
    else
      if let (some start, some stop) := (start?, item.getPos?) then
        if start < stop then addGapCompletion start stop type
      start? := none
      if item.isOfKind ``jsNamed && item[0].isIdent then
        let typed := item[0].getId.eraseMacroScopes.toString
        addPropertyCompletion item[0] (typed.dropEndWhile (· == '?')).toString type
      if item.isOfKind ``jsWhen then completeEntries type item[3] item[4] item[5]
  if let (some start, some stop) := (start?, closing.getPos?) then
    addGapCompletion start stop type

open Lean Elab Term Meta in
private meta partial def countSlots (entry : Syntax) : Nat :=
  if entry.isOfKind ``jsWhen then
    entry[4].getSepArgs.foldl (init := 1) fun count inner => count + countSlots inner
  else if entry.isOfKind ``jsNamed then
    if !entry[1].isNone || (entry[0].isIdent && entry[0].getId.eraseMacroScopes.toString.endsWith "?") then 1 else 0
  else 0

open Lean Elab Term Meta in
/-- `group?` is the slot of the enclosing `if`. -/
private meta partial def elabEntries (result : Ident) (object : ObjectType) (entries : _root_.Array Syntax)
    (group? : Option Nat) : StateT LiteralState TermElabM Unit := do
  let liftString (value : Term) : TermElabM Term := liftMacroM (liftConstructionString value)
  let newSlot : StateT LiteralState TermElabM Nat := modifyGet fun s =>
    (s.run.slots, { s with run := { s.run with slots := s.run.slots + 1 } })
  for entry in entries do
    let local_ := mkIdent (← mkFreshUserName `value)
    if entry.isOfKind ``jsSpread then
      if group?.isSome then throwErrorAt entry "`...` cannot be written under `if`. Write `...(if condition then some base else none)` instead"
      -- As in JavaScript, the copy happens before anything written after it runs.
      finishRun result (always := true)
      let source ← liftString ⟨entry[1]⟩
      -- Its type is checked at the end, by `vir_js_checked%`.
      let local_ := mkIdentFrom entry[1] local_.getId
      let statement ← if object.isNone && isObjectLiteral entry[1] then
          `(doElem| let $local_:ident : Lean.Vir.Js.Object := $source)
        else `(doElem| let $local_:ident := $source)
      let copy ← `(doElem| Lean.Vir.Js.Construction.Spread.spread $result $local_)
      modify fun s => { s with statements := s.statements ++ #[statement, copy], sources := s.sources.push local_ }
      continue
    if group?.isNone then
      let slots := countSlots entry
      if slots > 32 then throwErrorAt entry "an `if` can hold at most 31 optional properties"
      if (← get).run.slots + slots > 32 then finishRun result
    if entry.isOfKind ``jsWhen then
      let slot ← newSlot
      let outer ← get
      set { outer with statements := #[], run := { outer.run with fields := #[] } }
      elabEntries result object entry[4].getSepArgs (some slot)
      let inner ← get
      let fields ← fieldsTerm inner.run.fields
      let statement ← `(doElem|
        let $local_:ident : Option Lean.Vir.Js.Construction.Fields ← if $(⟨entry[1]⟩) then (do
          $[$inner.statements:doElem]*
          pure (some $fields)) else pure none)
      set { inner with
        statements := outer.statements.push statement
        run := { inner.run with fields := outer.run.fields.push (.group slot local_) } }
    else if entry.isOfKind ``jsNamed then
      let nameStx := entry[0]
      let written ← propertyName nameStx
      let suffixed := nameStx.isIdent && written.endsWith "?"
      let mayBeAbsent := suffixed || !entry[1].isNone
      let name := if suffixed then (written.dropEnd 1).toString else written
      if name == "__proto__" then throwErrorAt nameStx "an object literal cannot set `__proto__`"
      if (← get).seen.contains name then throwErrorAt nameStx "property `{name}` is given twice"
      let value : Term ← if entry[2].isNone then
          unless nameStx.isIdent do
            throwErrorAt nameStx "`{written}` needs a value: `{written} := ...`"
          pure ⟨nameStx⟩
        else liftString ⟨entry[2][1]⟩
      let statement ← withRef value <| match object with
        | some (typeName, table) => do
          let some info := findProperty? table name |
            throwErrorAt nameStx "`{name}` is not a property of `{.ofConstName typeName}`{suggestProperty table name}"
          let accessor := typeName ++ .str .anonymous name
          if nameStx.isIdent && (← getEnv).contains accessor then
            addConstInfo nameStx accessor
          let type ← exprToSyntax info.type
          if mayBeAbsent || group?.isSome then
            unless info.optional do throwErrorAt nameStx "property `{name}` of `{.ofConstName typeName}` is required"
          if mayBeAbsent then
            `(doElem| let $local_:ident ←
              Option.mapM (m := Lean.Vir.RuntimeM) Lean.Vir.Js.Property.Internal.write ($value : Option $type))
          else `(doElem| let $local_:ident ← Lean.Vir.Js.Property.Internal.write ($value : $type))
        | none => do
          if mayBeAbsent then
            `(doElem| let $local_:ident ←
              Option.mapM (m := Lean.Vir.RuntimeM) Lean.Vir.Js.Property.Internal.write $value)
          else
            let nested := !entry[2].isNone && isObjectLiteral entry[2][1]
            let value ← if nested then `(($value : Lean.Vir.Js.Object)) else pure value
            `(doElem| let $local_:ident ← Lean.Vir.Js.Property.Internal.write $value)
      let (field, slot?) ← if mayBeAbsent then do
          let slot ← newSlot
          pure (FieldTerm.optional slot local_, some slot)
        else pure (FieldTerm.always local_, group?)
      modify fun s => { s with
        statements := s.statements.push statement
        run := { s.run with names := s.run.names.push (name, slot?), fields := s.run.fields.push field }
        seen := s.seen.push name
        present := if mayBeAbsent || group?.isSome then s.present else s.present.push name }
    else throwUnsupportedSyntax

/-- Checks the spreads of a literal, once their types are known, and that together with
the names written they provide every required property. -/
syntax (name := checkedLiteral) "vir_js_checked% " "(" term "; " str,* "; " ident,* ")" term:max : term

private meta def missingProperties (typeName : Lean.Name) (table : _root_.Array PropertyInfo)
    (provided : _root_.Array _root_.String) : Lean.Elab.Term.TermElabM Unit := do
  let missing := table.filter fun info => !info.optional && !provided.contains info.name
  unless missing.isEmpty do
    let names := ", ".intercalate (missing.map fun info => s!"`{info.name}`").toList
    throwError "missing {names} for `{.ofConstName typeName}`"

open Lean Elab Term Meta in
@[term_elab checkedLiteral] meta def elabCheckedLiteral : TermElab := fun stx expected? => do
  let `(vir_js_checked% ($object; $provided,*; $sources,*) $value) := stx | throwUnsupportedSyntax
  let object ← elabType object
  let mut present := provided.getElems.map (·.getString)
  for source in sources.getElems do
    let mut type ← instantiateMVars (← inferType (← elabTerm source none))
    let mut certain := true
    repeat
      let head ← whnfR type
      if #[``Option, ``Js.UndefinedOr, ``Js.Nullable].any (head.isAppOfArity · 1) then
        type ← instantiateMVars head.appArg!
        certain := false
      else break
    if type.getAppFn.isMVar then throwErrorAt source "cannot tell the type of the object after `...`"
    let source? ← objectTable? type
    match ← objectTable? object, source? with
    | some (typeName, table), some (_, sourceTable) =>
      for info in sourceTable do
        for target in table do
          -- A `*` name says nothing about a target that a more specific name covers.
          let shadowed := sourceTable.any fun other => other.name != info.name &&
            nameCovers info.name other.name && nameCovers other.name target.name
          if namesOverlap info.name target.name && !shadowed then
            unless ← propertyFits info.type target.type do
              throwErrorAt source "property `{info.name}` has type `{info.type}` here, but \
                `{target.name}` of `{.ofConstName typeName}` has type `{target.type}`"
        if certain && !info.optional then present := present.push info.name
    | some _, none => throwErrorAt source "expected an object with declared properties, not `{type}`"
    | none, some _ => pure ()
    | none, none =>
      -- An open object takes anything that is a `Js.Object`.
      unless ← isDefEq type (mkConst ``Js.Object) do
        withLocalDeclD `source type fun local_ => do
          unless (← coerceSimple? local_ (mkConst ``Js.Object)) matches .some _ do
            throwErrorAt source "expected an object, not `{type}`"
  if let some (typeName, table) ← objectTable? object then missingProperties typeName table present
  elabTerm value expected?

open Lean Elab Term Meta in
@[term_elab objectLiteral] meta def elabObjectLiteral : TermElab := fun stx expected? => do
  tryPostponeIfNoneOrMVar expected?
  let unknown := m!"cannot tell which object this is. Give it a type, such as \
    `let options : Options ← js%\{ ... }`, or `Js.Object` for an open object"
  let some expected := expected? | throwError unknown
  let expected ← instantiateMVars expected
  -- Without `←`, the type is the object itself, or an optional parameter of it.
  let mut plain := expected
  repeat
    let type ← whnfR plain
    unless #[``Option, ``Js.UndefinedOr, ``Js.Nullable].any (type.isAppOfArity · 1) do break
    plain ← instantiateMVars type.appArg!
  if (← objectTable? plain).isSome || [``Js.Object, ``Js.Any].any (← whnfR plain).isConstOf then
    throwError "creating an object is an action; write `← js%\{ ... }`"
  let mut action := expected
  repeat
    if action.isApp then break
    let some unfolded ← unfoldDefinition? action | break
    action := unfolded
  let .app _ object := action | throwError unknown
  let object ← instantiateMVars object
  let wrapped := object
  -- An optional parameter fixes the type as `Option T`; the object is still a `T`.
  let mut object := object
  let mut wrap : Term → TermElabM Term := pure
  repeat
    let type ← whnfR object
    if type.isAppOfArity ``Option 1 then
      let previous := wrap
      wrap := fun value => do previous (← `(some $value))
    else if type.isAppOfArity ``Js.UndefinedOr 1 || type.isAppOfArity ``Js.Nullable 1 then
      let previous := wrap
      wrap := fun value => do previous (← `(Lean.Vir.JsHandleView.unsafeCast $value))
    else break
    object ← instantiateMVars type.appArg!
  if object.getAppFn.isMVar then
    tryPostpone
    throwError unknown
  let table? ← objectTable? object
  let head ← whnfR object
  unless table?.isSome || head.isConstOf ``Js.Object || head.isConstOf ``Js.Any do
    throwError "`{object}` is not an object type. Declare it with `js_object`, or use `Js.Object`"
  if let some (type, _) := table? then
    completeEntries type stx[0] stx[1][0] stx[2]
  let result := mkIdent (← mkFreshUserName `object)
  let ((), state) ← (do
    elabEntries result table? stx[1][0].getSepArgs none
    finishRun result (always := true)).run {}
  let sources := state.sources
  if sources.isEmpty then
    if let some (typeName, table) := table? then missingProperties typeName table state.present
  let statements := state.statements
  let objectStx ← exprToSyntax object
  let wrappedStx ← exprToSyntax wrapped
  let mut value ← `((Lean.Vir.JsHandleView.unsafeCast $result : $objectStx))
  unless sources.isEmpty do
    let provided := state.present.map fun name => Syntax.mkStrLit name
    value ← `(vir_js_checked% ($objectStx; $provided,*; $sources,*) $value)
  value ← wrap value
  let term ← `(do
    $[$statements:doElem]*
    pure ($value : $wrappedStx))
  withMacroExpansion stx term <| elabTermEnsuringType term expected

/-- Fills a new native array. The element type comes from the expected type, so
the elements coerce to it. -/
@[inline] def Construction.array [Monad m] [MonadLiftT RuntimeM m]
    (fill : Lean.Vir.Js.Array α → m Unit) : m (Lean.Vir.Js.Array α) := do
  let array ← (Lean.Vir.Js.Array.empty : RuntimeM (Lean.Vir.Js.Array α))
  fill array
  return array

/-- Native array construction without an intermediate Lean array. -/
scoped syntax "js#[" term,* "]" : term

macro_rules
  | `(js#[ $values:term,* ]) => do
    let array ← Lean.Macro.addMacroScope `array
    let array := Lean.mkIdent array
    let writes ← values.getElems.mapM fun value => do
      let value ← liftConstructionString value
      `(doElem| Lean.Vir.Js.Construction.element $array $value)
    `(Lean.Vir.Js.Construction.array fun $array => do
      $[$writes:doElem]*
      pure ())

end Lean.Vir.Js
