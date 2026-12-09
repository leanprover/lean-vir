# Data boundaries

VIR exposes several ways to move values between Lean and JavaScript. They are
not competing serialization layers: each one exists for a distinct combination
of **locality** (in-memory vs. network/storage vs. build-time) and **who owns
the call** (JavaScript calling Lean vs. Lean calling JavaScript).

Start here to choose the right boundary before reading the detailed API guides.

## Two axes: locality and caller

1. **In-memory vs. wire/storage:**
   - **In-memory** mechanisms stay inside one live VIR runtime instance in one
     browser tab or Node process. They preserve object identity, mutability,
     prototypes and handles, and they end when `program.dispose()` /
     `runtime.dispose()` runs. They cannot cross JSON-RPC, HTTP, `postMessage`,
     or `localStorage`.
   - **Wire/storage** mechanisms cross a JSON boundary (LSP `RpcSession`, HTTP,
     `localStorage`, static `.json` files). Because plain JSON drops `BigInt`
     precision above `2^53 - 1`, `undefined`, `Uint8Array`, and nested `Option`
     tags (`none` vs. `some none` vs. `some ()`), Lean-to-Lean wire values use
     the explicit `json-safe-v1` codec rather than native JS values or opaque
     handles.
   - **Build-time static data** is compiled into `.irpkg` / `.virres` bundles
     ahead of time and needs no runtime serialization at all.

2. **JS-driven vs. Lean-driven:**
   - **JS-driven** code calls exported Lean functions via `program.call` /
     `program.callWith` (or `runtime.call` / `runtime.callWith`).
   - **Lean-driven** code runs inside Wasm Lean (`RuntimeM`, `DomM`, `ReactM`)
     and calls JS host APIs (`Dom`, `React`, `Infoview.RpcSession`, `fetch`),
     receiving JS handles or already-parsed `Js.Any` values inside callbacks.

## Quick decision map

| Scenario | Locality | Mechanism | Transport / host constraints | Guide |
| --- | --- | --- | --- | --- |
| Pass DOM, Canvas, React, Promise, or AbortSignal values between Lean and JS | In-memory | Nominal `@[vir_js_interface]` views (`Element`, `Js.String`, `Js.Promise`, `Js.Array α`, `Js.Any`) and `Js α` | Zero-copy handle table; synchronous host calls only (async work crosses as `Js.Promise` + `Js.Function.ofLean` callbacks); instance-local. | [Vir library](LEAN_VIR_LIBRARY.md#choose-a-boundary-representation), [Host bindings](../reference/HOST_BINDINGS.md) |
| Keep Lean state in JS (e.g. React `useState`/props) without decoding it | In-memory | `JSL α` (`LeanRef.toJSL` / `LeanRef.fromJSL`) and `RuntimeRef α` | Opaque carrier bound to one runtime instance; not serializable or clonable; dies on `dispose()`. `LeanRef.toJSL` allocates a fresh JS carrier object per call. | [Opaque Lean state](OPAQUE_LEAN_STATE.md) |
| JS host calls `@[vir_export]` with idiomatic JS values | In-memory | `program.call` / `runtime.call` (`"native"` codec) | Same process; uses `BigInt` (`Nat`/`Int`/`UInt64`), `undefined` (`Unit`), `Uint8Array` (`ByteArray`), tagged `{ kind }` variants/options. | [JavaScript API](JS_API.md#calls-and-manifest) |
| JS host fetches/loads JSON and passes a Lean type into `@[vir_export]` (or persists a return value as JSON) | Wire / storage | `JsonSafeWriter.generate` (`T → String`) + `callWith({ argumentRepresentation / resultRepresentation: "json-safe-v1" })` | Closed `Type 0` domain (no `Float`, handles, or callbacks; invariant-bearing stdlib maps use `registerClosedLibraryAdapter`). Requires JS glue around `callWith`. | [JSON-safe codecs](../design/JSON_SAFE_VALUE_CODEC.md) |
| Lean widget / client decodes a parsed JSON-RPC or `fetch` reply without JS glue | Wire / storage | `JsonSafeWriter.generateJson` (`T → Lean.Json`) on server + `JsonSafeDecoder.generate` / `Js.FromJsonSafe` / `Js.decode?` in client | Host already parsed JSON into `Js.Any` (e.g. Infoview `RpcSession.callWithOptions`). Wire mismatches return `Except.error`; runtime/getter/disposal errors propagate through `RuntimeM`. | [Infoview widgets](INFOVIEW.md#structured-typed-replies), [JSON-safe codecs](../design/JSON_SAFE_VALUE_CODEC.md#structured-leanjson-replies-and-lean-side-jsdecode) |
| Keep an opaque Lean server object alive across Infoview RPC calls | Wire (server-owned) | `Server.WithRpcRef` / `RpcPtr` kept as exact JS objects inside `Js.Any` / response views | Registered by `@leanprover/infoview`'s RPC client; copying its fields into a Lean record or JSON string breaks reference liveness. | [Infoview server references](INFOVIEW.md#server-references-and-response-types) |
| Consume external or third-party JSON schemas | Wire / storage | `Js.Object.get` + narrowing (`Js.String.fromAny`) or ordinary `Lean.Json` (`FromJson`) | Use for non-VIR schemas (LSP structures, third-party APIs). Avoid parsing huge Lean-to-Lean payloads with `Lean.Json.parse` inside Wasm IR when `Js.decode?` applies. | [Infoview sessions](INFOVIEW.md#server-references-and-response-types) |
| Ship static immutable data/code with a web app | Build-time | `.irpkg` / `.virres` resource bundles | Compiled ahead of time; no runtime JSON parsing; cannot carry live per-edit server state. | [Application setup](EMBEDDED_RESOURCES.md), [Resource bundles](../reference/RESOURCE_BUNDLES.md) |

All three value-codec entry points (`runtime.call`, `runtime.callWith`, and
`Js.decode?`) share **one** compiler classifier, **one** `{ native, value }`
manifest descriptor format, and **one** JS-to-Wasm materialization kernel; see
[Native value interfaces](../design/NATIVE_VALUE_INTERFACES.md).

## Precise transport and host constraints

- **Synchronous Wasm-to-JS boundary:** Host imports execute synchronously.
  Asynchronous browser or RPC APIs cross as exact native `Js.Promise` handles
  with Lean continuations (`Js.Function.ofLean` / `ofLeanVoid`), never by
  blocking Wasm execution.
- **Native vs. browser library split:** Native Lean code (such as an LSP server
  or a `VirCompiler` meta module) compiles to C/native shared libraries and
  **must not** import browser extern modules (`Vir.Js`, `Vir.Browser`,
  `Vir.React`, or the `Vir` umbrella). Keep shared protocol types in a pure Lean
  module that imports only `Vir.Package.*` / standard Lean libraries. See
  [native-precompiled clients](NATIVE_CLIENTS.md).
- **JSON-RPC already owns JSON framing:** In VS Code's Lean Infoview, every RPC
  travels `Lean server → Lean.Json → JSON-RPC stdio → VS Code → webview
  postMessage → parsed JS object`. Returning a `String` from
  `JsonSafeWriter.generate` double-escapes the payload as JSON-inside-JSON;
  return `Lean.Json` from `JsonSafeWriter.generateJson` so the transport
  serializes and parses the structure once.
- **JS carrier identity for `JSL`:** `LeanRef.toJSL` creates a fresh opaque
  JavaScript carrier object on each call. In React components, pass an existing
  JS carrier through props/state (or retain a `RuntimeRef` cell) when you need
  stable JavaScript object identity for `useMemo` or effect dependency arrays.
- **`json-safe-v1` domain boundaries:** Supported closed `Type 0` domains cover
  structures, inductives (including recursive ones), `Option`, `Array`, `List`,
  `ByteArray`, `String`, `Bool`, `Char`, literal-bound `Fin`, exact
  `Nat`/`Int`/`UInt64`, fixed-width `UInt8`/`16`/`32`, `Unit`, `Name`, and
  types with a registered `Vir.Interface.registerClosedLibraryAdapter` (such as
  `Std.TreeMap`). `Float`, native-server `USize`, inherited record flattening in
  the writer, handles, and callbacks are currently excluded and fail closed at
  elaboration or binding time.

## Sharing types across the LSP widget boundary

A flagship VIR use case is implementing an Infoview widget where a Lean LSP
server and a browser VIR widget share the same Lean datatypes across the RPC
boundary. Structure the project into three cleanly separated layers:

1. **Shared pure types (`Protocol.lean`):**
   Defines the closed Lean response/request types (and any
   `Vir.Interface.registerClosedLibraryAdapter` rules for `Std.TreeMap`, etc.).
   Imports **no** browser modules (`Vir.Js`, `Vir.Browser`, `Vir.React`).
2. **Native LSP server (`Server.lean`):**
   Imports `Protocol`, `public import Vir.Package.JsonSafeWriter`, and
   `meta import Vir.Compiler.Interface.JsonSafeWriter`. Generates
   `T → Lean.Json` via `Vir.Interface.JsonSafeWriter.generateJson` and returns
   it directly from `@[server_rpc_method]`.
3. **Browser VIR widget (`Client.lean`):**
   Imports `Protocol`, `Vir.Js`, `Vir.React`, `Vir.Infoview`, and
   `meta import Vir.Compiler.Interface.JsonSafeDecoder`. Generates the decoder
   via `Vir.Interface.JsonSafeDecoder.generate`, installs
   `Js.FromJsonSafe T`, and calls `Js.decode? (α := T) reply` inside the
   `RpcSession.callWithOptions` fulfillment handler.

Inside that widget, keep the three distinct kinds of state clearly separated:

- **Server-to-browser data snapshots** cross the wire via `json-safe-v1`
  (`generateJson` → `Js.decode?`).
- **Browser-local widget state** stays in Wasm memory across renders via
  `JSL Model` / `RuntimeRef`.
- **Server-owned opaque handles** (`Server.WithRpcRef` / `RpcPtr`) stay as exact
  JavaScript values rooted by `@leanprover/infoview`.

### Current `json-safe-v1` symmetry and planned follow-up

Today `json-safe-v1` covers the JS-driven boundary in both directions and the
Lean-driven boundary in the server-to-client direction:

| Side | Encode (`T → wire`) | Decode (`wire → Except String T`) |
| --- | --- | --- |
| **JS shell (JS-driven)** | `callWith({ resultRepresentation: "json-safe-v1" })` | `callWith({ argumentRepresentation: "json-safe-v1" })` |
| **Native Lean server** | `JsonSafeWriter.generateJson` (`Lean.Json`) / `generate` (`String`) | *Planned* (`JsonSafeReader` matching `json-safe-v1`) |
| **Browser VIR client (Lean-driven)** | *Planned* (`Js.ToJsonSafe` / `Js.encode`) | `Js.FromJsonSafe` / `Js.decode?` |

For small client-to-server requests today (such as cursor position or document
URI), pass ordinary `Js.Object` values to `RpcSession.callWithOptions`. Completing
symmetric Lean-driven `Js.encode`, server-side `JsonSafeReader`, and Lean
`deriving` handlers (inline `deriving` on pure `Protocol.lean` plus standalone
`deriving instance` in `Client.lean` to preserve the native/browser module split)
is tracked as a follow-up once the current experimental codec contract settles.

## Common pitfalls

- **Double-encoding JSON over `RpcSession`:** Do not return the `String` from
  `JsonSafeWriter.generate` from an RPC method and call `JSON.parse` in the
  widget; return `Lean.Json` from `JsonSafeWriter.generateJson` and decode the
  parsed `Js.Any` with `Js.decode?`.
- **Trying to serialize `JSL α`:** `JSL` is a runtime-local handle, not a wire
  format. Use `json-safe-v1` when state must survive `dispose()`, storage, or
  network transport.
- **Importing `Vir.Js` in shared or native modules:** Keep browser bindings out
  of server/meta modules so native compilation (`lake build` / `native-client`)
  never tries to compile `__vir_js:...` externs with C.
- **Decoding large Lean-to-Lean payloads with `Lean.Json.parse` in Wasm:**
  Browser-native `JSON.parse` plus `Js.decode?` avoids running a pure-Lean JSON
  parser inside interpreted Wasm IR.
- **Re-wrapping `JSL` on every render:** `LeanRef.toJSL` allocates a fresh JS
  object each time; keep the JS handle or use `RuntimeRef` when React needs
  referential stability.
