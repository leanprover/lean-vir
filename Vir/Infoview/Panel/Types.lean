/-
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
-/

module

public import Vir.Infoview.Client.Types

public section

namespace Lean.Vir.Infoview

/-- Exact upstream `PanelWidgetProps`; no VIR-owned props record is introduced. -/
@[vir_js_interface]
structure PanelWidgetProps extends Js.ObjectRef where
  private mk ::

@[inline] def PanelWidgetProps.unsafeFromHandle (handle : JsHandle) : PanelWidgetProps :=
  ⟨Js.ObjectRef.unsafeFromHandle handle⟩

@[inline] instance : JsHandleView PanelWidgetProps where
  toHandle := fun value => value.handle
  unsafeFromHandle := PanelWidgetProps.unsafeFromHandle

/-- Exact upstream infoview `DocumentPosition`. -/
@[vir_js_interface]
structure PanelPosition extends Js.ObjectRef where
  private mk ::

@[inline] def PanelPosition.unsafeFromHandle (handle : JsHandle) : PanelPosition :=
  ⟨Js.ObjectRef.unsafeFromHandle handle⟩

@[inline] instance : JsHandleView PanelPosition where
  toHandle := fun value => value.handle
  unsafeFromHandle := PanelPosition.unsafeFromHandle

/-- Exact upstream `InteractiveGoal` object. -/
@[vir_js_interface]
structure InteractiveGoal extends Js.ObjectRef where
  private mk ::

@[inline] def InteractiveGoal.unsafeFromHandle (handle : JsHandle) : InteractiveGoal :=
  ⟨Js.ObjectRef.unsafeFromHandle handle⟩

@[inline] instance : JsHandleView InteractiveGoal where
  toHandle := fun value => value.handle
  unsafeFromHandle := InteractiveGoal.unsafeFromHandle

/-- Exact upstream RPC result containing the native array of interactive goals. -/
@[vir_js_interface]
structure InteractiveGoals extends Js.ObjectRef where
  private mk ::

@[inline] def InteractiveGoals.unsafeFromHandle (handle : JsHandle) : InteractiveGoals :=
  ⟨Js.ObjectRef.unsafeFromHandle handle⟩

@[inline] instance : JsHandleView InteractiveGoals where
  toHandle := fun value => value.handle
  unsafeFromHandle := InteractiveGoals.unsafeFromHandle

/-- Exact upstream `InteractiveTermGoal` object. -/
@[vir_js_interface]
structure InteractiveTermGoal extends Js.ObjectRef where
  private mk ::

@[inline] def InteractiveTermGoal.unsafeFromHandle (handle : JsHandle) : InteractiveTermGoal :=
  ⟨Js.ObjectRef.unsafeFromHandle handle⟩

@[inline] instance : JsHandleView InteractiveTermGoal where
  toHandle := fun value => value.handle
  unsafeFromHandle := InteractiveTermGoal.unsafeFromHandle

/-- Exact upstream `InteractiveHypothesisBundle` object. -/
@[vir_js_interface]
structure InteractiveHypothesisBundle extends Js.ObjectRef where
  private mk ::

@[inline] def InteractiveHypothesisBundle.unsafeFromHandle (handle : JsHandle) : InteractiveHypothesisBundle :=
  ⟨Js.ObjectRef.unsafeFromHandle handle⟩

@[inline] instance : JsHandleView InteractiveHypothesisBundle where
  toHandle := fun value => value.handle
  unsafeFromHandle := InteractiveHypothesisBundle.unsafeFromHandle

/-- Exact upstream `CodeWithInfos` tagged-text value. -/
@[vir_js_interface]
structure CodeWithInfos extends Js.ObjectRef where
  private mk ::

@[inline] def CodeWithInfos.unsafeFromHandle (handle : JsHandle) : CodeWithInfos :=
  ⟨Js.ObjectRef.unsafeFromHandle handle⟩

@[inline] instance : JsHandleView CodeWithInfos where
  toHandle := fun value => value.handle
  unsafeFromHandle := CodeWithInfos.unsafeFromHandle

/-- Exact upstream type-popup response, including nested tagged code and documentation. -/
@[vir_js_interface]
structure InfoPopup extends Js.ObjectRef where
  private mk ::

@[inline] def InfoPopup.unsafeFromHandle (handle : JsHandle) : InfoPopup :=
  ⟨Js.ObjectRef.unsafeFromHandle handle⟩

@[inline] instance : JsHandleView InfoPopup where
  toHandle := fun value => value.handle
  unsafeFromHandle := InfoPopup.unsafeFromHandle

/-- Native infoview editor connection and API receivers. -/
@[vir_js_interface]
structure EditorConnection extends Js.ObjectRef where
  private mk ::

@[inline] def EditorConnection.unsafeFromHandle (handle : JsHandle) : EditorConnection :=
  ⟨Js.ObjectRef.unsafeFromHandle handle⟩

@[inline] instance : JsHandleView EditorConnection where
  toHandle := fun value => value.handle
  unsafeFromHandle := EditorConnection.unsafeFromHandle
@[vir_js_interface]
structure EditorApi extends Js.ObjectRef where
  private mk ::

@[inline] def EditorApi.unsafeFromHandle (handle : JsHandle) : EditorApi :=
  ⟨Js.ObjectRef.unsafeFromHandle handle⟩

@[inline] instance : JsHandleView EditorApi where
  toHandle := fun value => value.handle
  unsafeFromHandle := EditorApi.unsafeFromHandle

/-- Native LSP document/position pair accepted by EditorApi.insertText. -/
@[vir_js_interface]
structure TextDocumentPositionParams extends Js.ObjectRef where
  private mk ::

@[inline] def TextDocumentPositionParams.unsafeFromHandle (handle : JsHandle) : TextDocumentPositionParams :=
  ⟨Js.ObjectRef.unsafeFromHandle handle⟩

@[inline] instance : JsHandleView TextDocumentPositionParams where
  toHandle := fun value => value.handle
  unsafeFromHandle := TextDocumentPositionParams.unsafeFromHandle

/-- Native 'here' | 'above' string union. -/
@[vir_js_interface]
structure TextInsertKind where
  private mk ::
  handle : JsHandle

@[inline] def TextInsertKind.unsafeFromHandle (handle : JsHandle) : TextInsertKind :=
  ⟨handle⟩

@[inline] instance : JsHandleView TextInsertKind where
  toHandle := TextInsertKind.handle
  unsafeFromHandle := TextInsertKind.unsafeFromHandle

end Lean.Vir.Infoview
