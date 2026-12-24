module

public import Lean.Data.Json
public import VirSlicePrettyM.Exports

/-!
Standalone native-Lean reference oracle for the `prettyM` slice.
Zero VIR or FIR dependency: parses a JSON array of compact `Std.Format`
requests and emits exact rendered text plus ordered style events.

Usage:
  prettyMSliceOracle <requests-json-file> <output-json-file>
-/

public section

open Lean

private def parseBehavior (j? : Option Json) : Except String Std.Format.FlattenBehavior :=
  match j? with
  | none => .ok .allOrNone
  | some .null => .ok .allOrNone
  | some (.str "allOrNone") => .ok .allOrNone
  | some (.str "fill") => .ok .fill
  | some (.num n) =>
    if n == 0 then .ok .allOrNone
    else if n == 1 then .ok .fill
    else .error s!"unsupported group behavior number: {n}"
  | some other => .error s!"unsupported group behavior: {other}"

private def parseNatField (obj : Json) (key : String) (defaultVal : Option Nat := none) :
    Except String Nat :=
  match obj.getObjVal? key with
  | .error _ =>
    match defaultVal with
    | some d => .ok d
    | none => .error s!"missing required Nat field '{key}'"
  | .ok .null =>
    match defaultVal with
    | some d => .ok d
    | none => .error s!"missing required Nat field '{key}'"
  | .ok (.num n) =>
    if n.exponent == 0 && n.mantissa >= 0 then .ok n.mantissa.toNat
    else .error s!"expected non-negative integer for '{key}', got {n}"
  | .ok other => .error s!"expected Nat for '{key}', got {other}"

private def parseIntField (obj : Json) (key : String) : Except String Int :=
  match obj.getObjVal? key with
  | .ok (.num n) =>
    if n.exponent == 0 then .ok n.mantissa
    else .error s!"expected integer for '{key}', got {n}"
  | .ok other => .error s!"expected Int for '{key}', got {other}"
  | .error err => .error err

private partial def parseFormat (j : Json) : Except String Std.Format := do
  let kind ← j.getObjValAs? String "kind"
  match kind with
  | "nil" => .ok .nil
  | "line" => .ok .line
  | "align" =>
    let force ← match j.getObjVal? "force" with
      | .ok (.bool b) => .ok b
      | .ok .null | .error _ => .ok false
      | .ok other => .error s!"expected bool for align.force, got {other}"
    .ok (.align force)
  | "text" =>
    let text ← j.getObjValAs? String "text"
    .ok (.text text)
  | "nest" =>
    let indent ← parseIntField j "indent"
    let bodyJson ← j.getObjVal? "body"
    let body ← parseFormat bodyJson
    .ok (.nest indent body)
  | "append" =>
    let leftJson ← j.getObjVal? "left"
    let rightJson ← j.getObjVal? "right"
    let left ← parseFormat leftJson
    let right ← parseFormat rightJson
    .ok (.append left right)
  | "group" =>
    let bodyJson ← j.getObjVal? "body"
    let body ← parseFormat bodyJson
    let behavior ← parseBehavior (j.getObjVal? "behavior" |>.toOption)
    .ok (.group body behavior)
  | "tag" =>
    let tag ← parseNatField j "tag"
    let bodyJson ← j.getObjVal? "body"
    let body ← parseFormat bodyJson
    .ok (.tag tag body)
  | other => .error s!"unsupported Std.Format node kind: {other}"

private def eventToJson (ev : VirSlicePrettyM.PrettyEvent) : Json :=
  Json.mkObj [
    ("kind", Json.num ev.kind),
    ("text", Json.str ev.text),
    ("value", Json.str (toString ev.value))
  ]

private def runVector (item : Json) : Except String Json := do
  let name ← item.getObjValAs? String "name"
  let req ← item.getObjVal? "request"
  let fmtJson ← req.getObjVal? "format"
  let fmt ← parseFormat fmtJson
  let width ← parseNatField req "width"
  let indent ← parseNatField req "indent" (some 0)
  let column ← parseNatField req "column" (some 0)
  let trace := VirSlicePrettyM.prettyFormatTraceRaw fmt width indent column
  let events := trace.eventsRev.reverse.toArray.map eventToJson
  .ok <| Json.mkObj [
    ("name", Json.str name),
    ("trace", Json.mkObj [
      ("text", Json.str trace.text),
      ("events", Json.arr events)
    ])
  ]

def main (args : List String) : IO UInt32 := do
  match args with
  | [requestsPath, outputPath] =>
    let raw ← IO.FS.readFile requestsPath
    let json ← match Json.parse raw with
      | .ok j => pure j
      | .error err =>
        IO.eprintln s!"failed to parse requests JSON: {err}"
        return 2
    let arr ← match json.getArr? with
      | .ok a => pure a
      | .error err =>
        IO.eprintln s!"expected top-level JSON array: {err}"
        return 2
    let mut out : Array Json := #[]
    for item in arr do
      match runVector item with
      | .ok row => out := out.push row
      | .error err =>
        IO.eprintln s!"failed to evaluate vector: {err}"
        return 2
    IO.FS.writeFile outputPath (Json.arr out |>.pretty)
    return 0
  | _ =>
    IO.eprintln "usage: prettyMSliceOracle <requests-json-file> <output-json-file>"
    return 2
