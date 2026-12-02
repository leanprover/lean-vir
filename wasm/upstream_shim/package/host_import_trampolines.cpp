/*
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
*/

#include "decl_provider.h"
#include "host_import_limits.h"

#include <array>
#include <cstring>

#include "runtime/io.h"
#include "runtime/object.h"
#include "util/name.h"

extern "C" lean_obj_res vir_js_call_objects(uint32_t slot, lean_object ** argv, uint32_t argc);

namespace {

lean_obj_res failed_dispatch(bool is_io) {
    // A pure call cannot continue with a placeholder. The JS boundary retires
    // the instance. IO must report an error so Lean bind stops the continuation.
    if (!is_io) __builtin_trap();
    return lean_io_result_mk_error(lean_mk_io_user_error(lean_mk_string("JavaScript host import failed")));
}

template <typename... Args>
lean_obj_res dispatch(lean_obj_arg boxed_slot, Args... args) {
    uint32_t slot = lean_unbox_uint32(boxed_slot);
    lean_dec(boxed_slot);
    std::array<lean_object *, sizeof...(Args)> argv{{args...}};
    bool is_io = lean::vir::host_import_is_io(slot);
    lean_obj_res result = nullptr;
    if (lean::vir::host_import_value_arity(slot) == argv.size()) {
        result = vir_js_call_objects(slot, argv.data(), argv.size());
    }
    for (lean_obj_arg arg : argv) lean_dec(arg);
    if (result == nullptr) return failed_dispatch(is_io);
    return is_io ? lean_io_result_mk_ok(result) : result;
}

} // namespace

// The interpreter's native entry points are boxed. These are the only dispatch
// addresses exposed to its symbol resolver, independent of package slot count.
extern "C" lean_obj_res vir_js_dispatch_0(lean_obj_arg slot) {
    return dispatch(slot);
}
extern "C" lean_obj_res vir_js_dispatch_1(lean_obj_arg slot, lean_obj_arg a1) {
    return dispatch(slot, a1);
}
extern "C" lean_obj_res vir_js_dispatch_2(lean_obj_arg slot, lean_obj_arg a1, lean_obj_arg a2) {
    return dispatch(slot, a1, a2);
}
extern "C" lean_obj_res vir_js_dispatch_3(lean_obj_arg slot, lean_obj_arg a1, lean_obj_arg a2, lean_obj_arg a3) {
    return dispatch(slot, a1, a2, a3);
}
extern "C" lean_obj_res vir_js_dispatch_4(lean_obj_arg slot, lean_obj_arg a1, lean_obj_arg a2, lean_obj_arg a3, lean_obj_arg a4) {
    return dispatch(slot, a1, a2, a3, a4);
}
extern "C" lean_obj_res vir_js_dispatch_5(lean_obj_arg slot, lean_obj_arg a1, lean_obj_arg a2, lean_obj_arg a3, lean_obj_arg a4, lean_obj_arg a5) {
    return dispatch(slot, a1, a2, a3, a4, a5);
}
extern "C" lean_obj_res vir_js_dispatch_6(lean_obj_arg slot, lean_obj_arg a1, lean_obj_arg a2, lean_obj_arg a3, lean_obj_arg a4,
    lean_obj_arg a5, lean_obj_arg a6) {
    return dispatch(slot, a1, a2, a3, a4, a5, a6);
}
extern "C" lean_obj_res vir_js_dispatch_7(lean_obj_arg slot, lean_obj_arg a1, lean_obj_arg a2, lean_obj_arg a3, lean_obj_arg a4,
    lean_obj_arg a5, lean_obj_arg a6, lean_obj_arg a7) {
    return dispatch(slot, a1, a2, a3, a4, a5, a6, a7);
}
extern "C" lean_obj_res vir_js_dispatch_8(lean_obj_arg slot, lean_obj_arg a1, lean_obj_arg a2, lean_obj_arg a3, lean_obj_arg a4,
    lean_obj_arg a5, lean_obj_arg a6, lean_obj_arg a7, lean_obj_arg a8) {
    return dispatch(slot, a1, a2, a3, a4, a5, a6, a7, a8);
}
extern "C" lean_obj_res vir_js_dispatch_9(lean_obj_arg slot, lean_obj_arg a1, lean_obj_arg a2, lean_obj_arg a3, lean_obj_arg a4,
    lean_obj_arg a5, lean_obj_arg a6, lean_obj_arg a7, lean_obj_arg a8, lean_obj_arg a9) {
    return dispatch(slot, a1, a2, a3, a4, a5, a6, a7, a8, a9);
}
extern "C" lean_obj_res vir_js_dispatch_10(lean_obj_arg slot, lean_obj_arg a1, lean_obj_arg a2, lean_obj_arg a3, lean_obj_arg a4,
    lean_obj_arg a5, lean_obj_arg a6, lean_obj_arg a7, lean_obj_arg a8, lean_obj_arg a9,
    lean_obj_arg a10) {
    return dispatch(slot, a1, a2, a3, a4, a5, a6, a7, a8, a9, a10);
}
extern "C" lean_obj_res vir_js_dispatch_11(lean_obj_arg slot, lean_obj_arg a1, lean_obj_arg a2, lean_obj_arg a3, lean_obj_arg a4,
    lean_obj_arg a5, lean_obj_arg a6, lean_obj_arg a7, lean_obj_arg a8, lean_obj_arg a9,
    lean_obj_arg a10, lean_obj_arg a11) {
    return dispatch(slot, a1, a2, a3, a4, a5, a6, a7, a8, a9, a10, a11);
}
extern "C" lean_obj_res vir_js_dispatch_12(lean_obj_arg slot, lean_obj_arg a1, lean_obj_arg a2, lean_obj_arg a3, lean_obj_arg a4,
    lean_obj_arg a5, lean_obj_arg a6, lean_obj_arg a7, lean_obj_arg a8, lean_obj_arg a9,
    lean_obj_arg a10, lean_obj_arg a11, lean_obj_arg a12) {
    return dispatch(slot, a1, a2, a3, a4, a5, a6, a7, a8, a9, a10, a11, a12);
}
extern "C" lean_obj_res vir_js_dispatch_13(lean_obj_arg slot, lean_obj_arg a1, lean_obj_arg a2, lean_obj_arg a3, lean_obj_arg a4,
    lean_obj_arg a5, lean_obj_arg a6, lean_obj_arg a7, lean_obj_arg a8, lean_obj_arg a9,
    lean_obj_arg a10, lean_obj_arg a11, lean_obj_arg a12, lean_obj_arg a13) {
    return dispatch(slot, a1, a2, a3, a4, a5, a6, a7, a8, a9, a10, a11, a12, a13);
}
extern "C" lean_obj_res vir_js_dispatch_14(lean_obj_arg slot, lean_obj_arg a1, lean_obj_arg a2, lean_obj_arg a3, lean_obj_arg a4,
    lean_obj_arg a5, lean_obj_arg a6, lean_obj_arg a7, lean_obj_arg a8, lean_obj_arg a9,
    lean_obj_arg a10, lean_obj_arg a11, lean_obj_arg a12, lean_obj_arg a13, lean_obj_arg a14) {
    return dispatch(slot, a1, a2, a3, a4, a5, a6, a7, a8, a9, a10, a11, a12, a13, a14);
}
extern "C" lean_obj_res vir_js_dispatch_15(lean_obj_arg slot, lean_obj_arg a1, lean_obj_arg a2, lean_obj_arg a3, lean_obj_arg a4,
    lean_obj_arg a5, lean_obj_arg a6, lean_obj_arg a7, lean_obj_arg a8, lean_obj_arg a9,
    lean_obj_arg a10, lean_obj_arg a11, lean_obj_arg a12, lean_obj_arg a13, lean_obj_arg a14,
    lean_obj_arg a15) {
    return dispatch(slot, a1, a2, a3, a4, a5, a6, a7, a8, a9, a10, a11, a12, a13, a14, a15);
}

namespace lean::vir {
namespace {

struct host_dispatch_symbol {
    char const * stem;
    char const * boxed;
    void * address;
};

#define VIR_HOST_DISPATCH(n) \
    { "vir_js_dispatch_" #n, "vir_js_dispatch_" #n "___boxed", reinterpret_cast<void *>(vir_js_dispatch_##n) }
host_dispatch_symbol const symbols[] = {
    VIR_HOST_DISPATCH(0), VIR_HOST_DISPATCH(1), VIR_HOST_DISPATCH(2), VIR_HOST_DISPATCH(3),
    VIR_HOST_DISPATCH(4), VIR_HOST_DISPATCH(5), VIR_HOST_DISPATCH(6), VIR_HOST_DISPATCH(7),
    VIR_HOST_DISPATCH(8), VIR_HOST_DISPATCH(9), VIR_HOST_DISPATCH(10), VIR_HOST_DISPATCH(11),
    VIR_HOST_DISPATCH(12), VIR_HOST_DISPATCH(13), VIR_HOST_DISPATCH(14), VIR_HOST_DISPATCH(15),
};
#undef VIR_HOST_DISPATCH
static_assert(sizeof(symbols) / sizeof(*symbols) == max_host_import_arity + 1);

// Name numerals in the package format fit in uint32_t. Larger atomic
// numerals can name the synthetic declarations without reserving user names.
constexpr uint64_t dispatch_name_base = uint64_t{UINT32_MAX} + 1;

} // namespace

name mk_host_dispatch_name(uint32_t arity) {
    return name(name(), nat(lean_uint64_to_nat(dispatch_name_base + arity)));
}

char const * host_dispatch_stem_for_name(name const & n) {
    if (!n.is_numeral() || !n.is_atomic()) return nullptr;
    uint64_t numeral = lean_uint64_of_nat(n.get_numeral().raw());
    if (numeral < dispatch_name_base || numeral - dispatch_name_base > max_host_import_arity) return nullptr;
    return symbols[numeral - dispatch_name_base].stem;
}

void * find_host_dispatch_symbol(char const * symbol) {
    for (auto const & entry : symbols) {
        if (std::strcmp(symbol, entry.boxed) == 0) return entry.address;
    }
    return nullptr;
}

} // namespace lean::vir
