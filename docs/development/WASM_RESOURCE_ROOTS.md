# Wasm-owned resource roots

The resource root allocator contract and post-trap clear-path maintenance
invariants now live in
[OBJECT_ABI.md](../reference/OBJECT_ABI.md#post-trap-resource-root-invariants).

For allocator failure-injection and integration checks, run
`npm run test:resource-roots` and `npm run test:runtime:pure`
([HARNESS.md](../HARNESS.md#smallest-useful-check)).
