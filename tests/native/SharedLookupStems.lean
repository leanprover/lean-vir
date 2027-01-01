/-
Copyright (c) 2027 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
-/
import Lean
import tools.GenerateNativeWrappers

open Lean Vir.GeneratePackage Vir.GenerateNativeWrappers

#eval show CoreM Unit from do
  let externs ← IO.ofExcept (resolveNativeExterns (← getEnv))
  IO.ofExcept (validateSharedLookupStems externs)
  let lookup (name : Name) : CoreM NativeExtern := do
    let some ext := externs.find? (·.name == name) | throwError "missing extern {name}"
    return ext
  let reject (reason : String) (group : Array NativeExtern) : CoreM Unit := do
    if (validateSharedLookupStems group).isOk then
      throwError "unexpectedly accepted shared lookup stem with {reason}"

  -- Restore the raw provider stem to simulate forgetting the proof wrapper override.
  let unary ← lookup `USize.ofNat
  let proof ← lookup `USize.ofNat32
  reject "different arities" #[unary, { proof with symbol := unary.symbol }]

  let len ← lookup `String.length
  let internal ← lookup `String.Internal.length
  IO.ofExcept (validateSharedLookupStems #[internal, len])
  reject "different parameter types" #[len, { internal with
    params := internal.params.map fun p => { p with ty := .uint32 } }]
  reject "different ownership" #[len, { internal with
    params := internal.params.map fun p => { p with borrow := !p.borrow } }]
  reject "different result representation" #[len, { internal with resultType := .uint32 }]
  -- A client matching one signature must still agree with the other one.
  let client := { internal with name := `Client.length }
  IO.ofExcept (validateSharedLookupStems #[internal, client])
  reject "a third alias" #[len, internal, client]
  reject "a third alias in reverse order" #[internal, len, client]
