# Documentation

Start with the [runnable Quickstart](../examples/tutorials/quickstart/README.md)
and [application setup](guides/EMBEDDED_RESOURCES.md) to run Lean in your app,
or the [developer guide](DEVELOPER_GUIDE.md) to work on VIR itself.
Read [support scope](SUPPORT.md) for what is officially supported versus
experimental.

## Start and core guides (supported)

- [Quickstart](../examples/tutorials/quickstart/README.md): complete standalone
  greeting project (`lake exe publish _site`).
- [Application setup](guides/EMBEDDED_RESOURCES.md): Lake dependency pinning,
  `@[vir_export]` / `@[vir_startup]` / `vir_extern_fallback`, publishing
  `forSite`, and browser initialization.
- [Data boundaries](guides/DATA_BOUNDARIES.md): choose between in-memory handles
  (`Js.*`, `JSL`), native calls (`call`), and JSON-safe wire codecs (`callWith`,
  `Js.decode?`).
- [Lean library](guides/LEAN_VIR_LIBRARY.md): supported `Vir.Js` / `Vir.Runtime`
  value representations, host imports, and experimental browser helpers.
- [Opaque Lean state](guides/OPAQUE_LEAN_STATE.md): pass Lean values across JS
  and React through `JSL α` handles without serializing.
- [JavaScript exceptions](design/JS_EXCEPTIONS.md): catching recoverable host
  exceptions in `RuntimeM` and returning expected failures from custom bindings.
- [Support scope](SUPPORT.md): official runtime and interop boundary versus
  experimental conveniences.

## Experimental guides

- [React and JSX](guides/REACT.md): native values, components, hooks, JSX
  builders, and cancellation/callback-guard patterns.
- [Infoview widgets and RPC](guides/INFOVIEW.md): live editor widgets, sessions,
  `Server.WithRpcRef`, and ProofWidgets compatibility. Try the
  [RPC tutorial](../examples/tutorials/RpcReferenceWidget.md) and the
  [Native Infoview example](../examples/VirNativeInfoview/README.md).
- [JSON-safe codecs](design/JSON_SAFE_VALUE_CODEC.md): experimental
  `json-safe-v1` writers, native Lean readers, `Js.decode?` decoders, and closed
  library adapters.
- [Native-precompiled clients](guides/NATIVE_CLIENTS.md): using VIR's compiler
  and interface tools in native-precompiled Lean projects.

## Reference: JS runtime, packaging, and binary contracts

- [JavaScript runtime API](guides/JS_API.md) and
  [direct runtime calls](guides/CALL_LEAN_FROM_JS.md): lower-level SDK loader,
  value conversion, generations, and custom JS hosts.
- [Resource bundles](reference/RESOURCE_BUNDLES.md) and
  [resource lifecycle](guides/RESOURCE_LIFETIME.md): pack values, compatibility,
  embedding, acquisition, cancellation, and overlapping loads.
- [Build architecture](reference/BUILD_ARCHITECTURE.md) and
  [package tooling](guides/PACKAGES.md): Lake facets, runtime distribution,
  loose `.irpkg` outputs, and SDK installation.
- [Host bindings](reference/HOST_BINDINGS.md): JS identity, foreign-value
  lifetime, rollback, UI cleanup, and runtime disposal.
- [Native value interfaces](design/NATIVE_VALUE_INTERFACES.md) and
  [tagged Option values](design/OPTION_VALUES.md): boundary value interface
  semantics and descriptor contract (`native-value-interfaces.ts`).
- [Generator](reference/GENERATE_PACKAGE.md): module inputs, closure selection,
  and `.irpkg` emission.
- [Package format](reference/IRPKG_FORMAT.md): binary sections and embedded
  interface manifest.
- [Object ABI](reference/OBJECT_ABI.md) and
  [Wasm resource roots](development/WASM_RESOURCE_ROOTS.md): Lean object
  construction, pointer ownership, and post-trap root clearing.
- [Runtime composition](development/MANAGED_RUNTIME_COMPOSITION.md): shared
  JS runtime ownership machinery and conversion layers.
- [Upstream boundary](reference/UPSTREAM_BOUNDARY.md): interpreter and
  package-provider contract.
- [Client-native externs](reference/CLIENT_NATIVE_EXTERNS.md): C/C++ provider
  integration.

## Development: contribute, bind, and validate

- [Developer guide](DEVELOPER_GUIDE.md): implementation map and top-level call
  flows.
- [CONTRIBUTING.md](../CONTRIBUTING.md): branch, PR, API-change, and
  documentation rules.
- [Harness](HARNESS.md): local setup, smallest useful checks, and CI workflows.
- [Review assumptions](development/REVIEW_ASSUMPTIONS.md): supported-input
  assumptions and validation boundaries.
- [Examples and fixtures](development/EXAMPLES_AND_FIXTURES.md): example layout
  and oracle rules.
- [Binding translation](reference/BINDING_MODALITIES.md),
  [shipped bindings workflow](SHIPPED_BINDINGS.md), and
  [type anchors](TYPE_ANCHORS.md): TypeScript-to-Lean binding generation,
  review, and structural-debugging fixtures.
- [Performance](development/PERFORMANCE.md) and
  [browser benchmarks](../benchmarks/browser/README.md): measurement workflows.
- [Surface analysis](development/SURFACE_ANALYSIS.md): static dependency reports;
  [API inventory](API_COVERAGE.md): tracked coverage.
- [Mailbox protocol](development/MAILBOX_PROTOCOL.md): agent coordination.
