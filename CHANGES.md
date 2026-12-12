# unreleased
------------------------------

 - [infoview] Import the widget from Lean without installing Node or npm.
   The widget uses the matching runtime pack. Core and binding imports
   work without a pack (#323, #334).
 - [build] Compile independent Wasm objects and generate browser packages
   in parallel. Set `VIR_WASM_JOBS=1` or `VIR_PACKAGE_JOBS=1` to run the
   corresponding phase serially (#328, #329).
 - [runtime] Reduce startup work when checking package manifests and
   preparing calls. Quickstart now displays initialization errors
   (#330, #331, #332).
 - [react] Render portals, set a root identifier prefix and decode
   JSON-safe arrays and lists. The new host bindings require a matching
   runtime with resource compatibility 19 (#333).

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
