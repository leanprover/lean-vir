/-
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
-/

module

public import Vir.Js.Generated

public section

/-! JavaScript string literals and templates. -/

namespace Lean.Vir.Js

/-- A JavaScript string literal. It is a plain `Js.String`, converted the first time it
is used and then kept. -/
scoped macro:max "js#" value:str : term => `(Lean.Vir.JsValue.Internal.literal $value)

/-- The bytes are known while compiling. Lean computes those of a text literal only. -/
class Internal.KnownBytes (bytes : List UInt8) : Prop where

instance : Internal.KnownBytes (no_index []) := ⟨⟩
instance (byte : UInt8) (bytes : List UInt8) : Internal.KnownBytes (no_index (byte :: bytes)) := ⟨⟩

/-- `text` is a literal such as `"title"`, and not a variable or a computed text. -/
class IsLiteral (text : _root_.String) : Prop where

instance (text : _root_.String) [Internal.KnownBytes text.toByteArray.data.toList] : IsLiteral text := ⟨⟩

@[inline] instance (text : _root_.String) [IsLiteral text] : CoeDep _root_.String text Name :=
  ⟨⟨Lean.Vir.JsValue.Internal.literal text⟩⟩

/-- Native template interpolation: embedded Js values undergo JavaScript ToString
left-to-right, once each. Literal syntax uses Lean's interpolation escapes. -/
scoped syntax:max "js#!" interpolatedStr(term) : term

macro_rules
  | `(js#! $text:interpolatedStr) => do
    let mut result ← `(pure (Lean.Vir.JsValue.Internal.literal ""))
    let mut started := false
    for chunk in text.raw.getArgs do
      match chunk.isInterpolatedStrLit? with
      | some literal =>
          if literal.isEmpty then continue
          let literal ← `(Lean.Vir.JsValue.Internal.literal $(Lean.quote literal))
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

end Lean.Vir.Js
