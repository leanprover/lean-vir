/*
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
*/

// Types for the runtime modules that `npm run check:js-types` checks. Internal:
// the SDK does not ship this file, so its JavaScript must work without it.

import type {
  BoundaryInterface, Effect, NativeDescriptor, NativeSignature, RecursiveDescriptorRef, ValueInterface,
} from "../native-value-interfaces.js";
import type { VirRuntime } from "./core.js";
import type { OBJECT_ABI_EXPORTS } from "./object-abi-exports.js";
import type { ConstructorScratch } from "./constructor-scratch.js";

export type {
  BoundaryInterface, Effect, NativeDescriptor, NativeSignature, RecursiveDescriptorRef, ValueInterface,
};

/** Address of a Lean object, or a small value that Lean encodes as one. */
export type ObjectPointer = number;

type ExportName = (typeof OBJECT_ABI_EXPORTS)[number];

/** Exports that take or return something other than numbers. */
interface SpecialExports {
  vir_obj_resource(value: unknown): ObjectPointer;
  vir_obj_resource_externref(object: ObjectPointer): unknown;
  vir_obj_uint64_scalar(value: bigint): ObjectPointer;
  vir_obj_uint64_value(object: ObjectPointer): bigint;
  vir_obj_inc(object: ObjectPointer): void;
  vir_obj_dec(object: ObjectPointer): void;
  vir_resource_roots_clear(): void;
}

// The other exports, by argument count. They all take and return numbers.
type TakesNone =
  | "vir_call_error" | "vir_call_error_size" | "vir_closure_call_error"
  | "vir_closure_call_error_size" | "vir_obj_decimal_size" | "vir_obj_level_zero"
  | "vir_obj_name_string_size" | "vir_resource_roots_active" | "vir_resource_roots_capacity"
  | "vir_resource_roots_reusable" | "vir_last_trap_message" | "vir_last_trap_message_size";
type TakesOne =
  | "vir_resolve_call_export" | "vir_obj_array_size" | "vir_obj_byte_array_data"
  | "vir_obj_byte_array_size" | "vir_obj_float_array_data" | "vir_obj_float_array_size"
  | "vir_resource_is_null" | "vir_obj_expr_lit" | "vir_obj_expr_sort" | "vir_obj_float"
  | "vir_obj_float_value" | "vir_obj_float32" | "vir_obj_float32_value" | "vir_obj_int_decimal"
  | "vir_obj_level_succ" | "vir_obj_name_key" | "vir_obj_name_string" | "vir_obj_resource_is_valid"
  | "vir_obj_nat_decimal" | "vir_obj_is_scalar" | "vir_obj_scalar" | "vir_obj_scalar_value"
  | "vir_obj_string_data" | "vir_obj_string_size" | "vir_obj_tag" | "vir_obj_uint32"
  | "vir_obj_uint32_value" | "vir_obj_usize_scalar" | "vir_obj_usize_value";
type TakesTwo =
  | "vir_obj_array" | "vir_obj_array_get" | "vir_obj_byte_array" | "vir_obj_float_array"
  | "vir_obj_ctor_scalar_data" | "vir_obj_expr_app" | "vir_obj_expr_bvar" | "vir_obj_expr_fvar"
  | "vir_obj_expr_mvar" | "vir_obj_expr_scalar_u8" | "vir_obj_field" | "vir_obj_int"
  | "vir_obj_level_imax" | "vir_obj_level_max" | "vir_obj_level_mvar" | "vir_obj_level_param"
  | "vir_obj_literal_nat" | "vir_obj_literal_string" | "vir_obj_nat" | "vir_obj_string";
type TakesThree =
  | "vir_call_resolved_objects" | "vir_obj_ctor" | "vir_obj_expr_const";
type TakesFour =
  | "vir_closure_apply_objects";
type TakesFive =
  | "vir_obj_expr_forall" | "vir_obj_expr_lambda" | "vir_obj_expr_proj";
type TakesSix =
  | "vir_obj_expr_let";
type TakesSeven =
  | "vir_obj_ctor_layout";

type Numeric =
  & { readonly [Name in TakesNone]: () => number }
  & { readonly [Name in TakesOne]: (a: number) => number }
  & { readonly [Name in TakesTwo]: (a: number, b: number) => number }
  & { readonly [Name in TakesThree]: (a: number, b: number, c: number) => number }
  & { readonly [Name in TakesFour]: (a: number, b: number, c: number, d: number) => number }
  & { readonly [Name in TakesFive]: (a: number, b: number, c: number, d: number, e: number) => number }
  & { readonly [Name in TakesSix]: (a: number, b: number, c: number, d: number, e: number, f: number) => number }
  & { readonly [Name in TakesSeven]:
      (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => number };

/** The object ABI. Compare with `wasm/upstream_shim/abi` when an export changes. */
export type WasmExports = SpecialExports & Numeric & { readonly memory: WebAssembly.Memory };

// Fails to compile when the types above and OBJECT_ABI_EXPORTS list different names.
type Same<A extends B, B extends C, C = A> = A;
export type CheckedExports = Same<Exclude<keyof WasmExports, "memory">, ExportName>;

/** The one owner of a Lean value held by a JavaScript handle or callback. */
export interface LeanObjectCell {
  runtime: RuntimeInstance | null;
  object: ObjectPointer;
  live: boolean;
  onRelease: (() => void) | null;
  /** `null` for a plain handle. Callbacks carry their signature. */
  callType: BoundaryInterface | null;
}

export interface HostStateForObjects {
  trackLeanObjectHandleCell(cell: LeanObjectCell): void;
  recordFinalizerError(error: unknown): void;
}

type UseBytes<T> = (ptr: number, byteLength: number) => T;
type DecimalReader = "vir_obj_nat_decimal" | "vir_obj_int_decimal";

/** Members of the `VirRuntime` class that the checked modules use. */
export interface RuntimeCore {
  readonly exports: WasmExports;
  /** `null` after disposal. */
  readonly hostState: HostStateForObjects | null;
  readonly failure: Error | null;
  readonly disposed: boolean;
  readonly disposing: boolean;
  targetPointerBytes(): number;
  allocBytes(bytes: Uint8Array): number;
  allocByteLength(byteLength: number, label: string): number;
  freeBytes(ptr: number): void;
  readWasmString(ptr: number, byteLength: number): string;
  rootResourceObject(value: unknown, message: string): ObjectPointer;
  makeObjectValue(type: BoundaryInterface, value: unknown, label: string): ObjectPointer;
  liftObjectValue(type: BoundaryInterface, object: ObjectPointer, label: string): unknown;
}

/** Methods that object-core.js adds to the `VirRuntime` prototype. */
export interface ObjectCoreMethods {
  hasObjectValueExports(): boolean;
  makeJsObjectValue(type: BoundaryInterface, value: unknown, label: string): ObjectPointer;
  makeObjectScalar(value: number, label: string): ObjectPointer;
  makeObjectDecimal(
    constructorName: "vir_obj_nat" | "vir_obj_int", decimal: string, label: string, scratch?: Scratch,
  ): ObjectPointer;
  withWasmString<T>(value: unknown, label: string, callback: UseBytes<T>, scratch?: Scratch): T;
  withWasmUtf8<T>(text: string, callback: UseBytes<T>, scratch?: Scratch): T;
  makeObjectResource(value: unknown, label: string): ObjectPointer;
  /** `callType` is `null` for a plain handle. */
  makeLeanObjectHandleTarget<T extends object>(
    object: ObjectPointer, label: string, callType: BoundaryInterface | null,
    makeTarget: (cell: LeanObjectCell) => T,
  ): T;
  makeLeanObjectHandleResource(object: ObjectPointer, label: string): object;
  requireLiveLeanObjectCell(cell: LeanObjectCell | undefined, label: string): LeanObjectCell;
  leanCallbackCell(callback: any, label: string): LeanObjectCell;
  leanObjectHandleCell(resource: any, label: string): LeanObjectCell;
  /** Returns false when the cell was already released. */
  releaseLeanObjectHandleCell(cell: LeanObjectCell): boolean;
  /** Release and clear the array. Entries set to 0 are skipped. */
  releaseOwnedObjects(objects: ObjectPointer[]): void;
  readObjectString(object: ObjectPointer): string;
  readObjectDecimal(object: ObjectPointer, decimalName: DecimalReader): string;
  readObjectScalar(object: ObjectPointer, label: string): number;
  liftJsObjectValue(type: BoundaryInterface, object: ObjectPointer, label: string): unknown;
  liftObjectResource(object: ObjectPointer, label: string): unknown;
  /** The caller owns the returned reference. */
  retainLeanObjectHandleValue(resource: any, label: string): ObjectPointer;
}

export interface RuntimeInstance extends RuntimeCore, ObjectCoreMethods {}

// Fails to compile when core.js drops or renames a member listed above.
type Provides<Members, Class extends { [Name in keyof Members]: unknown }> = Class;
export type CheckedCore = Provides<RuntimeCore, VirRuntime>;

export type Scratch = ConstructorScratch & { mismatchScope?: object };

export interface ConstructorLayout {
  objectFields: ObjectPointer[];
  usizeFields: bigint[] | number[];
  scalarBytes: Uint8Array;
}

/** Reads the payload of one variant case, and wraps a lifted payload. */
export interface VariantCase {
  read(value: Record<string, unknown>, label: string, scope?: object): unknown;
  wrap(payload?: unknown): object;
}
