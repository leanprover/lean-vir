# UPC-0005 Let an elaborator offer its own completion names

Status: candidate\
Kind: upstream-api\
Priority: medium\
Origin: Lean language server\
Last reviewed: 2027-01-02\
Owner: none\
Issue: none linked\
PR: none upstream\
Upstream timing: reproducible on Lean 4.37.1\
Removal target: the `T._properties` entries in `Vir/Js/Literal.lean`

## Summary

Could a term elaborator give the language server a list of names to complete?
Today it can only point at a structure whose field names fit. An embedded
language often knows its names from its own table instead.

## Impact

[VIR's `js_object`](https://github.com/leanprover/lean-vir/pull/450) declares
the type of a JavaScript object, and `js%{ preventScroll := true }` creates
one. Completing property names there is what TypeScript users expect. The names
can be any JavaScript property name and belong to a JavaScript value, so there
is no Lean structure behind them. Other embedded languages with their own
records, options or attributes have the same need.

## Reproduction

This example runs with Lean alone. Ask for completions after `wid` in an editor.

```lean
import Lean
open Lean Elab Term

syntax (name := options) "options%{" ident "}" : term

@[term_elab options] def elabOptions : TermElab := fun stx _ => do
  addCompletionInfo <| .fieldId stx[1] stx[1].getId (← getLCtx) `Options.names
  return mkNatLit 0

def Options.names : Unit := ()

example := options%{ wid }
```

The server offers nothing, and logs the panic `structure expected`. Now add
this before the `example`:

```lean
run_elab modifyEnv (registerStructure · {
  structName := `Options.names
  fields := #[`color, `width].map fun name =>
    { fieldName := name, projFn := `Options.names, subobject? := none, binderInfo := .default } })
```

The server offers `width`, although `Options.names` is not a structure.

## Where to look

- [`CompletionInfo`](https://github.com/leanprover/lean4/blob/v4.37.1/src/Lean/Elab/InfoTree/Types.lean#L106-L117)
  has a fixed set of cases. Of these, only `fieldId` completes record-like names.
- [`fieldIdCompletion`](https://github.com/leanprover/lean4/blob/v4.37.1/src/Lean/Server/Completion/CompletionCollectors.lean#L486-L503)
  uses the structure name only to look up its field names.

## Expected behavior

An elaborator passes the names itself, for example with a new case. The
spelling is illustrative:

```lean
| names (stx : Syntax) (typed : Option Name) (items : Array CompletionName)
```

Each item would have a label, and optionally a type or short description and a
declaration for documentation. The server would filter the items by the typed
text, as it does for fields. Existing cases keep their behavior.

## Current workaround

VIR registers the property names with `registerStructure` under
`T._properties`, which is a definition and not a structure. This has limits:

- `getStructureCtor` panics on such an entry. No Lean command we tried reaches
  it, but a later version could assume that every registered structure has a
  constructor.
- The editor cannot show a property's type.
- Lean completes one line at a time, so VIR adds an entry for each line of a
  literal that spans several lines.

A test asks the real Lean server for completions, so a toolchain upgrade that
breaks the workaround is noticed. Only completion reads these entries.

## Scope boundary

This asks for completion only. Checking the names, hover and go-to-definition
already work through existing APIs.
