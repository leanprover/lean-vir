/*
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
*/

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { readIrPackageInfo } from "../../scripts/packages/irpkg-format.mjs";
import { createVirRuntimeFactory } from "../../web/src/vir-runtime-node.js";
import { assert, createRuntimeModuleProject, join, readFile } from "./shared.mjs";

const directory = await mkdtemp(join(tmpdir(), "vir-js-interfaces-"));
try {
  const project = await createRuntimeModuleProject(join(directory, "modules"), {
    ViewLeft: `module
public import Vir.Js.Types
meta import Vir.Host
public section
namespace Views
open Lean.Vir
@[vir_js_interface] structure Left extends Js.ObjectRef where
  private mk ::
@[vir_js "views.left"] opaque Left.echo (value : @& Left) : RuntimeM Left
end Views
`,
    ViewRight: `module
public import Vir.Js.Types
meta import Vir.Host
public section
namespace Views
open Lean.Vir
@[vir_js_interface] structure Right extends Js.ObjectRef where
  private mk ::
end Views
`,
    ViewClient: `module
public import Vir.Js
public import ViewLeft
public import ViewRight
meta import Vir.Attributes
meta import Vir.Compiler.Interface.Classify.Signature
public section
namespace Views
open Lean.Vir
@[vir_js_interface "DiamondView"] structure Diamond extends Left, Right where
  private mk ::
@[vir_js_interface] structure Child extends Diamond where
  private mk ::
abbrev Canvas := Child

@[vir_js_interface] structure Phantom (_α : Type) where
  private mk ::
  handle : JsHandle
@[vir_js_interface] structure NestedPhantom (α : Type) where
  private mk ::
  view : Phantom α
abbrev Indexed := NestedPhantom String

run_meta do
  let .ok (.resource name label) ← Vir.Interface.interfaceType (Lean.mkConst \`\`Diamond)
    | Lean.throwError "expected a registered diamond view"
  unless name == \`\`Diamond && label == "DiamondView" do
    Lean.throwError "lost the nominal declaration or the custom label"

@[vir_js "views.echo"] opaque echo (value : @& Canvas) : RuntimeM Canvas
@[vir_js "views.callback"] opaque applyView (callback : Canvas → RuntimeM Canvas)
    (value : Canvas) : RuntimeM Canvas
@[vir_js "views.standalone"] opaque echoStandalone (value : @& Phantom String) :
    RuntimeM (Phantom String)
@[vir_js_explicit_conversion "views.convert"] opaque fromText (text : String) : RuntimeM Diamond
@[vir_js "views.promise"] opaque makePromise (_ : Unit) : RuntimeM (Js.Promise String)

@[vir_export] def echoView (value : Canvas) : RuntimeM Canvas := echo value
@[vir_export] def inherited (value : Canvas) : RuntimeM Left := value.echo
@[vir_export] def throughCallback (value : Canvas) : RuntimeM Canvas :=
  applyView (fun view => echo view) value
@[vir_export] def convert (text : String) : RuntimeM Diamond := fromText text
@[vir_export] def indexed (value : Indexed) : Indexed := value
@[vir_export] def standalone (value : Phantom String) : RuntimeM (Phantom String) :=
  echoStandalone value
@[vir_export] def classRoundTrip (value : Js.ObjectRef) : Js.ObjectRef :=
  JsHandleView.unsafeFromHandle (JsHandleView.toHandle value)
@[vir_export] def promise (value : Unit) : RuntimeM (Js.Promise String) := makePromise value
@[vir_export] def legacyArray (value : Js.Array String) : Js.Array String := value
@[vir_export] def legacyNullable (value : Js.Nullable String) : Js.Nullable String := value
@[vir_export] def legacyAny (value : Js.Any) : Js.Any := value
@[vir_export] def legacyObject (value : Js.Object) : Js.Object := value
@[vir_export] def retain (value : Nat) : RuntimeM Nat := do
  let ref ← LeanRef.toJSL value
  LeanRef.fromJSL ref
end Views
`,
    InvalidViews: `module
public import Vir.Js
meta import Vir.Host
meta import Vir.Compiler.Interface.LibraryAdapters
public section
open Lean.Vir
@[vir_js_interface] structure TooMany where
  handle : JsHandle
  extra : Bool
@[vir_js_interface] structure WrongField where
  value : Nat
@[vir_js_interface] structure Refined where
  handle : JsHandle
  proof : True
@[vir_js_interface] structure Recursive where
  handle : JsHandle
  next : Option Recursive
@[vir_js_interface] inductive SumView where
  | left (handle : JsHandle)
  | right (handle : JsHandle)
structure Untagged where
  handle : JsHandle
@[vir_js_interface] structure WrapsUntagged where
  value : Untagged
@[vir_js_interface] structure StoresParameter (α : Type) where
  value : α
@[vir_js_interface] structure StoresAlongsideHandle (α : Type) where
  handle : JsHandle
  value : α
@[vir_js "views.bare"] opaque bare (handle : JsHandle) : RuntimeM Js.ObjectRef
@[vir_js "views.dictionary"] opaque dictionary {α : Type} [JsHandleView α]
    (value : Js.ObjectRef) : RuntimeM Js.ObjectRef

structure AdapterFirst where
  handle : JsHandle
abbrev AdapterAlias := AdapterFirst
def decodeFirst (_ : String) : Except String AdapterAlias := .error "not callable"
def encodeFirst (_ : AdapterAlias) : String := ""
run_meta do
  Vir.Interface.registerClosedLibraryAdapter (Lean.mkConst \`\`AdapterAlias)
    (Lean.mkConst \`\`String) \`\`decodeFirst \`\`encodeFirst
attribute [vir_js_interface] AdapterFirst

@[vir_js_interface] structure InterfaceFirst where
  handle : JsHandle
def decodeSecond (_ : String) : Except String InterfaceFirst := .error "not callable"
def encodeSecond (_ : InterfaceFirst) : String := ""
run_meta do
  Vir.Interface.registerClosedLibraryAdapter (Lean.mkConst \`\`InterfaceFirst)
    (Lean.mkConst \`\`String) \`\`decodeSecond \`\`encodeSecond
`,
  });
  const built = project.build(["ViewClient"]);
  assert.equal(built.status, 0, built.stderr + built.stdout);
  const irpkg = join(directory, "views.irpkg");
  const generated = project.runVirIrpkg([
    irpkg, join(directory, "views.report.md"), "--target-marked-module", "ViewClient",
  ]);
  assert.equal(generated.status, 0, generated.stderr + generated.stdout);

  const bytes = await readFile(irpkg);
  const { manifest } = readIrPackageInfo(bytes);
  const imports = new Map(manifest.hostImports.map(entry => [entry.target, entry]));
  const exports = new Map(manifest.exports.map(entry => [entry.entry, entry]));
  function checkResource(type, name) {
    assert.equal(type.native.type.tag, "resource");
    assert.equal(type.native.metadata.declaration, name);
    assert.equal(type.value.tag, "jsReference");
  }
  checkResource(exports.get("Views.echoView").args[0].type, "Views.Child");
  checkResource(exports.get("Views.echoView").result, "Views.Child");
  checkResource(exports.get("Views.indexed").result, "Views.NestedPhantom");
  checkResource(exports.get("Views.classRoundTrip").result, "Lean.Vir.Js.ObjectRef");
  checkResource(imports.get("views.standalone").result, "Views.Phantom");
  checkResource(imports.get("views.left").args[0].type, "Views.Left");
  checkResource(imports.get("views.convert").result, "Views.Diamond");
  assert.equal(imports.get("views.convert").boundary, "explicitConversion");
  for (const target of ["views.echo", "views.left", "views.callback", "views.convert", "views.standalone"]) {
    assert.equal(imports.get(target).erasedPrefixArgs, 0);
  }
  const callback = imports.get("views.callback").args[0].type;
  assert.equal(callback.value.tag, "function");
  checkResource({ native: callback.native.metadata.signature.args[0], value: callback.value.args[0] }, "Views.Child");
  checkResource({ native: callback.native.metadata.signature.result, value: callback.value.result }, "Views.Child");

  checkResource(imports.get("views.promise").result, "Lean.Vir.Js");
  for (const name of ["legacyArray", "legacyNullable", "legacyAny", "legacyObject"]) {
    checkResource(exports.get(`Views.${name}`).result, "Lean.Vir.Js");
  }
  checkResource(imports.get("js.leanRef").result, "Lean.Vir.Js");
  checkResource(imports.get("js.leanRef.value").args[0].type, "Lean.Vir.Js");

  const wasmBytes = await readFile(process.argv[2] ?? new URL("../../web/public/vir-upstream.wasm", import.meta.url));
  const promise = Promise.resolve("preserved");
  const object = { text: "view" };
  const runtime = await createVirRuntimeFactory({ wasmBytes, hostBindings: {
    "views.echo": value => value,
    "views.left": value => value,
    "views.callback": (apply, value) => apply(value),
    "views.standalone": value => value,
    "views.convert": text => {
      assert.equal(text, "view");
      return object;
    },
    "views.promise": () => promise,
  } }).createRuntime({ irPackageSet: [bytes] });
  try {
    for (const name of ["echoView", "inherited", "throughCallback", "indexed", "classRoundTrip"]) {
      assert.equal(runtime.call(`Views.${name}`, object), object);
    }
    for (const value of [Symbol("token"), undefined, "union value", object]) {
      assert.equal(runtime.call("Views.standalone", value), value);
    }
    assert.equal(runtime.call("Views.convert", "view"), object);
    assert.equal(runtime.call("Views.promise", undefined), promise);
    assert.equal(runtime.call("Views.retain", 42n), 42n);
  } finally { runtime.dispose(); }

  const rejected = project.build(["InvalidViews"]);
  assert.notEqual(rejected.status, 0);
  const diagnostics = rejected.stderr + rejected.stdout;
  for (const pattern of [
    /TooMany.*exactly one runtime-relevant object field/,
    /WrongField.*runtime field must have type Lean.Vir.JsHandle/,
    /Refined.*Prop refinement fields are unsupported/,
    /Recursive.*expected a non-recursive structure/,
    /SumView.*expected a structure with one constructor/,
    /WrapsUntagged.*runtime field must have type Lean.Vir.JsHandle/,
    /StoresParameter.*runtime field must have type Lean.Vir.JsHandle/,
    /StoresAlongsideHandle.*exactly one runtime-relevant object field/,
    /invalid .+ declaration `bare`/,
    /invalid .+ declaration `dictionary`/,
    /a declaration with a registered library adapter cannot use @\[vir_js_interface\]/,
    /library adapters cannot replace primitive, reference or callable boundaries/,
  ]) {
    assert.match(diagnostics, pattern);
  }
  console.log("JS interface views: nominal layouts, imported diamond, callbacks and legacy resources passed");
} finally {
  await rm(directory, { recursive: true, force: true });
}
