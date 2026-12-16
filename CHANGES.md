# unreleased
------------------------------

 - [runtime] Catch synchronous throws from the built-in `Js.JSON.parse` and
   `Js.decodeURIComponent` providers with `catch e : Js.Exception`. Untyped
   `catch` and `<|>` still compile but now skip these recoverable throws.
   Move unconditional cleanup to `finally`. Regenerate packages for format 14
   and install matching runtime ABI 5 and resource compatibility 22 assets (#343).
 - [lean] `RuntimeM` now uses `EIO RuntimeFailure`. Code that used
   `unfold RuntimeM` to run `IO` no longer compiles. Keep ordinary `IO` in
   the outer block and call `RuntimeM.run` there. See the
   [migration guide](docs/design/JS_EXCEPTIONS.md#migrating-existing-handlers) (#343).

 - [lean] Support Lean 4.37.0-rc2 with matching browser runtime and SDK builds.

 - [lean] Support Lean 4.37.0-rc1 with a matching browser runtime and SDK.

 - [runtime] Prepare a verified runtime before opening owned programs from in-memory
   package bytes, sharing callable-contract validation, cancellation and disposal
   with URL loading. Preparation and byte creation use explicit cancellation;
   URL acquisition keeps its deadline (#278).
 - [lean] Support Lean 4.36.0 with a matching browser runtime and SDK.

# VIR v4.36.0-rc2
------------------------------

 - [lean] Support Lean 4.36.0-rc2, with matching browser runtime and SDK.
 - [runtime] Support byte-array size, mutation and equality, Float conversion
   and minimum/maximum, and proof-bearing character construction (#270).

# VIR v4.36.0-rc1
------------------------------

 - [lean] Support Lean 4.36.0-rc1 (#266).
 - [packages] Adapt package extraction to Lean's updated compiler metadata and
   reject unsupported spill-based interpreter instructions (#266).
 - [tests] Retain complete resource-test output and check expected diagnostics
   and timeout behavior (#266).
