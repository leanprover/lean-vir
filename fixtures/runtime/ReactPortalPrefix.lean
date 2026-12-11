/- Copyright (c) 2026 Lean FRO LLC. Released under Apache 2.0. -/
module

public import Vir.ProofWidgets.Jsx
public meta import Vir.Attributes

public section

namespace Vir.Fixtures.ReactPortalPrefix

open Lean.Vir Lean.Vir.Browser Lean.Vir.React

@[vir_export] def mount (container portalTarget : Element) (identifierPrefix : Js.String) :
    DomM Root := do
  let root ← Root.createWithPrefix container identifierPrefix
  let node ← ReactM.run do
    let view ← FunctionComponent.ofLean fun (_ : Js.Object) => do
      let id ← Hooks.useId
      let child ← jsx%{<span className="portal-child">{pure id}</span>}
      let portal ← React.createPortal child portalTarget
      jsx%{<section id={id}>{pure portal}</section>}
    Node.functionComponent view (← Js.Object.empty) (← Js.Array.empty (α := Node))
  root.render node
  return root

@[vir_export] def unmount (root : Root) : DomM Unit :=
  root.unmount

structure Item where
  label : String
  count : Nat
  deriving Js.FromJsonSafe

@[vir_export] def decodeArray (value : Js.Any) : RuntimeM (Except String (Array Item)) :=
  Js.decode? value

@[vir_export] def decodeList (value : Js.Any) : RuntimeM (Except String (List Item)) :=
  Js.decode? value

@[vir_export] def decodeNested (value : Js.Any) : RuntimeM (Except String (Array (Array Item))) :=
  Js.decode? value

end Vir.Fixtures.ReactPortalPrefix
