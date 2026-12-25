module

public import Lean.Data.Json
public import VirSlicePrettyM.Exports

/-!
Native Lean steady-state benchmark & oracle executable over `Std.Format.prettyM`
via `VirSlicePrettyM.prettyFormatTraceRaw`.

Parses the compact `Std.Format` JSON request ONCE outside the timed loop, then
measures pure `prettyFormatTraceRaw` execution with `IO.monoNanosNow` while
verifying every repeat equals repeat 1 outside the timed bracket.
-/

public section

open Lean

private def usage : String :=
  "usage: prettyMSliceBench --input FILE [--out-bytes FILE] [--warmup W] [--repeats R] [--steady-only]"

private structure Config where
  inputPath : String := ""
  outBytesPath : Option String := none
  warmup : Nat := 2
  repeats : Nat := 5
  steadyOnly : Bool := false

private def parseArgs (args : List String) : IO Config := do
  let rec go (rest : List String) (cfg : Config) : IO Config := do
    match rest with
    | [] => pure cfg
    | "--input" :: path :: tl => go tl { cfg with inputPath := path }
    | "--out-bytes" :: path :: tl => go tl { cfg with outBytesPath := some path }
    | "--warmup" :: w :: tl =>
      match w.toNat? with
      | some n => go tl { cfg with warmup := n }
      | none => throw <| IO.userError s!"invalid warmup: {w}"
    | "--repeats" :: r :: tl =>
      match r.toNat? with
      | some n => go tl { cfg with repeats := n }
      | none => throw <| IO.userError s!"invalid repeats: {r}"
    | "--steady-only" :: tl => go tl { cfg with steadyOnly := true }
    | flag :: _ => throw <| IO.userError s!"unknown or incomplete argument: {flag}\n{usage}"
  let cfg ← go args {}
  if cfg.inputPath.isEmpty then
    throw <| IO.userError s!"missing --input\n{usage}"
  pure cfg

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

private def maxSafeJsInt : Int := 9007199254740991

private def isAsciiDigit (c : Char) : Bool :=
  '0' ≤ c && c ≤ '9'

private def isCanonicalNatDecimal (s : String) : Bool :=
  if s == "0" then true
  else
    match s.toList with
    | [] => false
    | c :: rest => '1' ≤ c && c ≤ '9' && rest.all isAsciiDigit

private def isCanonicalIntDecimal (s : String) : Bool :=
  if isCanonicalNatDecimal s then true
  else
    match s.toList with
    | '-' :: c :: rest => '1' ≤ c && c ≤ '9' && rest.all isAsciiDigit
    | _ => false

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
    if n.exponent == 0 && n.mantissa >= 0 && n.mantissa <= maxSafeJsInt then
      .ok n.mantissa.toNat
    else
      .error s!"expected safe non-negative integer for '{key}', got {n}"
  | .ok (.str s) =>
    if isCanonicalNatDecimal s then
      match s.toNat? with
      | some v => .ok v
      | none => .error s!"failed to parse canonical Nat decimal for '{key}': {s}"
    else
      .error s!"expected canonical Nat decimal string for '{key}', got {s}"
  | .ok other => .error s!"expected Nat or canonical decimal string for '{key}', got {other}"

private def parseIntField (obj : Json) (key : String) : Except String Int :=
  match obj.getObjVal? key with
  | .ok (.num n) =>
    if n.exponent == 0 && n.mantissa >= -maxSafeJsInt && n.mantissa <= maxSafeJsInt then
      .ok n.mantissa
    else
      .error s!"expected safe integer for '{key}', got {n}"
  | .ok (.str s) =>
    if isCanonicalIntDecimal s then
      match s.toInt? with
      | some v => .ok v
      | none => .error s!"failed to parse canonical Int decimal for '{key}': {s}"
    else
      .error s!"expected canonical Int decimal string for '{key}', got {s}"
  | .ok other => .error s!"expected Int or canonical decimal string for '{key}', got {other}"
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

private def traceToJson (t : VirSlicePrettyM.PrettyTrace) : Json :=
  Json.mkObj [
    ("text", Json.str t.text),
    ("events", Json.arr (t.eventsRev.reverse.toArray.map eventToJson))
  ]

private def formatNatArray (xs : Array Nat) : String :=
  "[" ++ String.intercalate "," (xs.toList.map toString) ++ "]"

def main (args : List String) : IO Unit := do
  let cfg ← parseArgs args
  let raw ← IO.FS.readFile cfg.inputPath
  let req ← match Json.parse raw with
    | .ok j => pure j
    | .error err => throw <| IO.userError s!"failed to parse request JSON: {err}"
  let fmtJson ← match req.getObjVal? "format" with
    | .ok f => pure f
    | .error err => throw <| IO.userError err
  let fmt ← match parseFormat fmtJson with
    | .ok f => pure f
    | .error err => throw <| IO.userError err
  let width ← match parseNatField req "width" with
    | .ok v => pure v
    | .error err => throw <| IO.userError err
  let indent ← match parseNatField req "indent" (some 0) with
    | .ok v => pure v
    | .error err => throw <| IO.userError err
  let column ← match parseNatField req "column" (some 0) with
    | .ok v => pure v
    | .error err => throw <| IO.userError err

  let mut lastOut : VirSlicePrettyM.PrettyTrace := { text := "", eventsRev := [] }
  for _ in [:cfg.warmup] do
    lastOut := VirSlicePrettyM.prettyFormatTraceRaw fmt width indent column

  if cfg.steadyOnly then
    let t0 ← IO.monoNanosNow
    let mut checksum : Nat := 0
    for _ in [:cfg.repeats] do
      let out := VirSlicePrettyM.prettyFormatTraceRaw fmt width indent column
      checksum := checksum + out.text.utf8ByteSize + out.eventsRev.length
      lastOut := out
    let t1 ← IO.monoNanosNow
    if cfg.repeats == 0 && cfg.warmup == 0 then
      lastOut := VirSlicePrettyM.prettyFormatTraceRaw fmt width indent column
    if let some outPath := cfg.outBytesPath then
      IO.FS.writeFile outPath (traceToJson lastOut |>.compress)
    IO.println s!"\{\"mode\":\"steady-only\",\"outputTextBytes\":{lastOut.text.utf8ByteSize},\"eventCount\":{lastOut.eventsRev.length},\"repeats\":{cfg.repeats},\"totalNs\":{t1 - t0},\"checksum\":{checksum}}"
  else
    let mut samplesNs : Array Nat := Array.mkEmpty cfg.repeats
    let mut firstOut : Option VirSlicePrettyM.PrettyTrace := none
    let mut allRepeatsEqual : Bool := true
    for _ in [:cfg.repeats] do
      let t0 ← IO.monoNanosNow
      let out := VirSlicePrettyM.prettyFormatTraceRaw fmt width indent column
      let t1 ← IO.monoNanosNow
      samplesNs := samplesNs.push (t1 - t0)
      match firstOut with
      | none => firstOut := some out
      | some expected =>
        if out != expected then
          allRepeatsEqual := false
      lastOut := out
    if cfg.repeats == 0 then
      lastOut := VirSlicePrettyM.prettyFormatTraceRaw fmt width indent column
    if let some outPath := cfg.outBytesPath then
      IO.FS.writeFile outPath (traceToJson lastOut |>.compress)
    IO.println s!"\{\"mode\":\"samples\",\"outputTextBytes\":{lastOut.text.utf8ByteSize},\"eventCount\":{lastOut.eventsRev.length},\"warmup\":{cfg.warmup},\"repeats\":{cfg.repeats},\"allRepeatsEqual\":{allRepeatsEqual},\"samplesNs\":{formatNatArray samplesNs}}"
