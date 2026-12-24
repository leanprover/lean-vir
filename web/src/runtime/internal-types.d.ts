/*
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
*/

// Types shared by runtime modules that start with `// @ts-check`. Internal: the
// SDK ships this file only so that those modules also check in projects that
// compile the SDK's JavaScript with `allowJs`.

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

/** Exports whose C++ signature is not all 32-bit integers and floats. */
interface SpecialExports {
  vir_obj_resource(value: unknown): ObjectPointer;
  vir_obj_resource_externref(object: ObjectPointer): unknown;
  vir_obj_uint64_scalar(value: bigint): ObjectPointer;
  vir_obj_uint64_value(object: ObjectPointer): bigint;
  vir_obj_inc(object: ObjectPointer): void;
  vir_obj_dec(object: ObjectPointer): void;
  vir_obj_string(utf8: number, byteLength: number): ObjectPointer;
  vir_obj_ctor(tag: number, fields: number, count: number): ObjectPointer;
  vir_obj_ctor_layout(
    tag: number, objects: number, objectCount: number, usizes: number, usizeCount: number,
    scalars: number, scalarByteLength: number,
  ): ObjectPointer;
}

/** The object ABI. A misspelled name or a pointer of the wrong type is an error. */
export type WasmExports = SpecialExports & {
  readonly [Name in Exclude<ExportName, keyof SpecialExports>]: (...args: number[]) => number;
} & { readonly memory: WebAssembly.Memory };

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
