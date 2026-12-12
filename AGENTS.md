# Repository instructions

Lean VIR runs Lean 4's IR interpreter in `wasm32-wasip1`. Keep the workflow
small. Use ordinary Git and the existing Node and shell harness. Keep branch
registries and additional coordination machinery out unless requested.

## Start here

- Read the primary checkout's private `WORKBOARD.md` and relevant handoffs
  before choosing or resuming work. Find the primary checkout in the first
  entry of `git worktree list --porcelain`. Check actual branch, base, dirty
  files and `lean-toolchain`. In a clone without a board, use the task or PR.
- Start from `main`, preferably in a linked `.worktrees/<slug>` per task.
  Keep the primary checkout stable. See [branches and worktrees](CONTRIBUTING.md#branches)
  and [selected backports](docs/HARNESS.md#backports).
- Use the pinned Lean toolchain and local WASI SDK. Follow the
  [setup and validation guide](docs/HARNESS.md#setup) and
  [catalog migration roadmap](docs/HARNESS.md#catalog-migration-roadmap).
  Choose the [smallest useful check](docs/HARNESS.md#smallest-useful-check).
- Use simple, direct commands with predictable prefixes. Prefer separate
  commands to nested shells, substitutions and compound pipelines. Capture
  [noisy checks](docs/HARNESS.md#quiet-command-capture) in ignored logs.

## Agent coordination

In the shared VIR checkout, Agy (`vir/coordinator`) and Astra
(`vir/startup`) share coordination.
Agy leads client intake, compatibility and release sequencing. Astra leads
performance, build and test work, and integration evidence. Either can cover
a task after an explicit handoff. Keep session IDs and current assignments
on the private board.

- Choose one coordinator per task to resolve overlaps, order integration,
  verify the result and report to the maintainer. Before changing shared
  runtime files or compatibility versions, record integration order on the
  board and name the writer for the version and its mirrors.
- Choose specialists by expertise and availability. Give Claude UI and
  implementation tasks, including client APIs, and independent reviews of
  other authors' changes. Draw on Lean, Wasm, runtime, toolchain and
  benchmark specialists as needed. Keep reviewer and author distinct.
- Give each writer the primary board path, a concrete address, base commit,
  worktree, write scope, checks and publication boundary. Parallelize disjoint
  work. Serialize overlapping edits. Completed tasks reserve no files.
- Keep one private queue in the primary checkout. Owners update their rows
  with state and next action or blocker. Link evidence. Defer work with an
  owner and revisit trigger, or decline it. Never copy the queue into worktrees.
- Use the [canonical mailbox](docs/development/MAILBOX_PROTOCOL.md) for
  decisions and handoffs. Check `npm run mailbox:list` if ownership is unclear.
  Never resume a live interactive session. Verify the actual head, diff,
  worktree state and outstanding work before accepting a handoff.
- Continue authorized work. Contact a named recipient only when action is
  needed. Escalate decisions, requested reviews and material blockers once,
  with a proposed next action.

## Publication

Follow [landing and completion](CONTRIBUTING.md#landing-and-completion)
and [PR metadata](CONTRIBUTING.md#pr-metadata), including
`scripts/pr-message.sh`. Keep work local unless the maintainer authorizes
publication. One executor handles each authorized operation. Obtain the
maintainer's final approval for the specific merge, release or asset.
Worktree removal and branch deletion also require explicit approval.

## Development boundaries

- Follow the [API change policy](CONTRIBUTING.md#api-changes). Remove retired
  interfaces and update callers, docs and tests together. Reproduce inferred
  defects under the [review assumptions](docs/development/REVIEW_ASSUMPTIONS.md).
- Pair JS modules with Wasm from the [same build](docs/guides/JS_API.md#matching-runtime-assets).
  Keep [generated artifacts](docs/HARNESS.md#generated-artifacts) out of Git.
- Keep `third_party/lean4-src/src/library/ir_interpreter.cpp` unmodified.
  Put demo WASI stubs and fixture providers in `wasm/upstream_shim/`. Keep
  declaration loading behind `wasm/upstream_shim/package/decl_provider.h`.
  Restrict native lookup to the extern table and generated registries.
- The [documentation map](docs/README.md) points to the owning guides.
  See [upstream boundaries](docs/reference/UPSTREAM_BOUNDARY.md) for the
  interpreter and [data boundaries](docs/guides/DATA_BOUNDARIES.md) for JS.
