/*
 * Client-native extern provider shim for `ConLeche.natHash` (`lean_nat_hash`)
 * and `isExclusiveUnsafe` (`lean_is_exclusive_obj`), both `static inline`
 * helpers in Lean 4.37's `<lean/lean.h>` (zero custom upstream C files).
 *
 * VIR's client-native extern manifest check verifies that each listed extern
 * symbol is exported by a provider object; this tiny translation unit exports
 * both symbols delegating directly to `<lean/lean.h>`'s own inline helpers.
 */
#define lean_nat_hash vir_slice_con_leche_lean_nat_hash_inline
#define lean_is_exclusive_obj vir_slice_con_leche_lean_is_exclusive_obj_inline
#include <lean/lean.h>
#undef lean_is_exclusive_obj
#undef lean_nat_hash

uint64_t lean_nat_hash(b_lean_obj_arg a) {
  return vir_slice_con_leche_lean_nat_hash_inline(a);
}

uint8_t lean_is_exclusive_obj(b_lean_obj_arg o) {
  return vir_slice_con_leche_lean_is_exclusive_obj_inline(o);
}
