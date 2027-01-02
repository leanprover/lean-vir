/-
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
-/

module

public import Vir.Browser.Types

public section

namespace Lean.Vir.Browser

/-! The types of the `RequestInit` properties `method` and `body`. -/

/-- The method of a request: `.post`, or a `Js.String` for any other verb. -/
inductive RequestMethod where
  | get | head | post | put | delete | patch | options
  /-- Any other method, such as `PROPFIND`. -/
  | custom (name : Js.String)

@[inline] instance : Coe Js.String RequestMethod := ⟨.custom⟩

/-- The string JavaScript uses for this method. -/
def RequestMethod.toJs : RequestMethod → RuntimeM Js.String
  | .get => pure (JsValue.Internal.literal "GET")
  | .head => pure (JsValue.Internal.literal "HEAD")
  | .post => pure (JsValue.Internal.literal "POST")
  | .put => pure (JsValue.Internal.literal "PUT")
  | .delete => pure (JsValue.Internal.literal "DELETE")
  | .patch => pure (JsValue.Internal.literal "PATCH")
  | .options => pure (JsValue.Internal.literal "OPTIONS")
  | .custom name => pure name

/-- The method for a JavaScript string, compared without converting it. -/
def RequestMethod.ofJs (value : Js.Any) : RuntimeM RequestMethod := do
  if ← Js.strictEqual value (JsValue.Internal.literal "GET") then return .get
  if ← Js.strictEqual value (JsValue.Internal.literal "HEAD") then return .head
  if ← Js.strictEqual value (JsValue.Internal.literal "POST") then return .post
  if ← Js.strictEqual value (JsValue.Internal.literal "PUT") then return .put
  if ← Js.strictEqual value (JsValue.Internal.literal "DELETE") then return .delete
  if ← Js.strictEqual value (JsValue.Internal.literal "PATCH") then return .patch
  if ← Js.strictEqual value (JsValue.Internal.literal "OPTIONS") then return .options
  return .custom (JsHandleView.unsafeCast value)

@[inline] instance : Js.Property RequestMethod Js.String :=
  ⟨RequestMethod.toJs⟩
@[inline] instance : Js.Property.Read RequestMethod RequestMethod := ⟨RequestMethod.ofJs⟩

/--
The body of a request, as TypeScript's `BodyInit`: a `Js.String`, `FormData`,
`URLSearchParams`, a `Blob`, a `Js.ArrayBuffer`, or a view of one, such as
`Js.Uint8Array`. Convert Lean text with `← text.toJs` and Lean bytes with
`← Js.Uint8Array.ofBytes bytes`. A `ReadableStream` has no Lean view yet.
-/
structure BodyInit where
  private mk ::
  toJs : Js.Any

@[inline] def BodyInit.ofString (body : Js.String) : BodyInit := ⟨Js.erase body⟩
@[inline] def BodyInit.ofFormData (body : FormData) : BodyInit := ⟨Js.erase body⟩
@[inline] def BodyInit.ofURLSearchParams (body : URLSearchParams) : BodyInit := ⟨Js.erase body⟩
@[inline] def BodyInit.ofBlob (body : Blob) : BodyInit := ⟨Js.erase body⟩
@[inline] def BodyInit.ofArrayBuffer (body : Js.ArrayBuffer) : BodyInit := ⟨Js.erase body⟩
@[inline] def BodyInit.ofArrayBufferView (body : Js.ArrayBufferView) : BodyInit := ⟨Js.erase body⟩

@[inline] instance : Coe Js.String BodyInit := ⟨BodyInit.ofString⟩
@[inline] instance : Coe FormData BodyInit := ⟨BodyInit.ofFormData⟩
@[inline] instance : Coe URLSearchParams BodyInit := ⟨BodyInit.ofURLSearchParams⟩
@[inline] instance : Coe Blob BodyInit := ⟨BodyInit.ofBlob⟩
@[inline] instance : Coe Js.ArrayBuffer BodyInit := ⟨BodyInit.ofArrayBuffer⟩
@[inline] instance : Coe Js.ArrayBufferView BodyInit := ⟨BodyInit.ofArrayBufferView⟩

@[inline] instance : Js.Property BodyInit Js.Any := ⟨fun body => pure body.toJs⟩
@[no_expose] instance : Js.Property.Read BodyInit BodyInit := ⟨fun body => pure ⟨body⟩⟩

end Lean.Vir.Browser
