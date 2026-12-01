/-
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
-/

module

meta import Vir.Attributes
public import Vir.Browser
public import fixtures.FormatPretty

open Lean.Vir Lean.Vir.Browser

@[vir_js "test.resources.hostLabel"]
public opaque Vir.Resources.Test.hostLabel : RuntimeM (Js String)

@[vir_export]
public def Vir.Resources.Test.readHostLabel : RuntimeM (Js String) :=
  Vir.Resources.Test.hostLabel

@[vir_export]
public def Vir.Resources.Test.readDocument : DomM (Js Document) :=
  Document.current

@[vir_export]
public def Vir.Resources.Test.prettyScore : Nat :=
  Vir.Fixtures.FormatPretty.formatPrettyScore

@[vir_export]
public def Vir.Resources.Test.leanError : IO Unit :=
  throw (IO.userError "resource recoverable error")

-- Startup markers remain callable exports, not an automatic creation action.
@[vir_startup]
public def Vir.Resources.Test.manualStartup : IO Unit :=
  throw (IO.userError "startup requires an explicit call")

namespace Vir.Resources.Test

@[vir_export]
public def inspectLayout (element : @& Js Element) : DomM (Js.Array Float) := do
  let window ← Window.current
  let rect ← Element.getBoundingClientRect element
  Js.Array.ofArray #[
    ← DOMRect.getLeft rect, ← DOMRect.getTop rect, ← DOMRect.getRight rect, ← DOMRect.getBottom rect,
    ← DOMRect.getWidth rect, ← DOMRect.getHeight rect, ← DOMRect.getX rect, ← DOMRect.getY rect,
    ← Window.getInnerWidth window, ← Window.getInnerHeight window,
    ← Window.getScrollX window, ← Window.getScrollY window
  ]

@[vir_export]
public def inspectDOM (parent : @& Js HTMLElement) (child : @& Js HTMLElement) :
    DomM (Js.Array Js.Any.Value) := do
  let doc ← Document.current
  let element := HTMLElement.toElement parent
  let childElement := HTMLElement.toElement child
  let id ← JsValue.ofString "vir-priority-child"
  let className ← JsValue.ofString "vir-priority-parent"
  let selector ← JsValue.ofString ".vir-priority-parent"
  let marker ← JsValue.ofString "data-marker"
  let color ← JsValue.ofString "color"
  let tokens ← Element.getClassList element
  let style ← Window.getComputedStyle (← Window.current) element
  let inlineStyle ← ElementCSSInlineStyle.fromElementNullable element
  let removed ← match ← Js.Nullable.toOption inlineStyle with
    | some value => CSSStyleDeclaration.removeProperty (← ElementCSSInlineStyle.getStyle value) color
    | none => JsValue.ofString ""
  let matched ← Element.matchesSelector element selector
  let closest ← Element.closest childElement selector
  let contains ← Element.contains element (← Js.Nullable.ofJs (Element.toNode childElement))
  let clone ← Element.cloneNode element (← JsValue.ofBool true)
  let found ← Document.getElementById doc id
  let hadAttribute ← Element.hasAttribute element marker
  Element.removeAttribute element marker
  HTMLElement.focus child
  let focused ← Document.getActiveElement doc
  HTMLElement.blur child
  let blurred ← Document.getActiveElement doc
  HTMLElement.setHidden parent (← HiddenState.untilFound)
  let hidden ← HTMLElement.getHidden parent
  HTMLElement.setHidden parent (HiddenState.ofBool (← JsValue.ofBool false))
  let hostHash ← Location.getHash (← Window.getLocation (← Window.current))
  Js.Array.ofArray #[
    Js.erase (← Document.getBody doc), Js.erase (← Document.getDocumentElement doc),
    Js.erase found, Js.erase focused, Js.erase blurred,
    Js.erase matched, Js.erase closest, Js.erase contains, Js.erase clone,
    Js.erase (← Element.getParentElement childElement), Js.erase (← DOMTokenList.contains tokens className),
    Js.erase (← CSSStyleDeclaration.getPropertyValue style color), Js.erase removed,
    Js.erase hadAttribute, Js.erase (← Element.hasAttribute element marker),
    Js.erase hidden, Js.erase (← HTMLElement.getDataset parent), Js.erase hostHash,
    Js.erase (← HTMLElement.fromElementNullable element)
  ]

@[vir_export]
public def replaceContent (element : @& Js Element) (child : @& Js Element) : DomM Unit :=
  do
    let text ← JsValue.ofString "VIR"
    Element.replaceChildren element (← Js.Array.ofArray #[
      NodeOrText.ofString text, NodeOrText.ofNode (Element.toNode child)])

@[vir_export]
public def addPriorityListeners (listener : @& Js EventListener) : DomM Unit := do
  let event ← JsValue.ofString "vir-priority"
  Window.addEventListener (← Window.current) event listener
  Document.addEventListener (← Document.current) event listener

@[vir_export]
public def removePriorityListeners (listener : @& Js EventListener) : DomM Unit := do
  let event ← JsValue.ofString "vir-priority"
  Window.removeEventListener (← Window.current) event listener
  Document.removeEventListener (← Document.current) event listener

@[vir_export]
public def observePrioritySize (element : @& Js Element) (notify : @& Js ResizeObserverCallback) :
    DomM (Js ResizeObserver) := do
  let observer ← ResizeObserver.create (← Js.Function.ofLean2Void fun entries observer =>
    Js.Function.call2Void notify entries observer)
  ResizeObserver.observe observer element
  pure observer

@[vir_export]
public def disconnectPrioritySize (observer : @& Js ResizeObserver) : DomM Unit :=
  ResizeObserver.disconnect observer

@[vir_export]
public def inspectURL (relative base : @& Js String) : DomM (Js.Array String) := do
  let url ← URL.create relative base
  Js.Array.ofArray #[← URL.getHref url, ← URL.getPathname url, ← URL.getSearch url, ← URL.getHash url]

@[vir_export]
public def fetchPriority (url : @& Js String) (init : @& Js.UndefinedOr Js.Object.Value) :
    DomM (Js.Promise Response) :=
  Fetch.fetch url init

@[vir_export]
public def inspectResponse (response : @& Js Response) : DomM (Js.Array Js.Any.Value) := do
  Js.Array.ofArray #[Js.erase (← Response.getOk response), Js.erase (← Response.getStatus response)]

@[vir_export]
public def textResponse (response : @& Js Response) : DomM (Js.Promise String) :=
  Response.text response

@[vir_export]
public def jsonResponse (response : @& Js Response) : DomM (Js.Promise Js.Any.Value) :=
  Response.json response

end Vir.Resources.Test

namespace Vir.Resources.Test

@[vir_export]
public def numericBuffers (bytes : @& ByteArray) : RuntimeM (Js.Array Js.Any.Value) := do
  let floats ← Js.Float32Array.ofArray #[1 / 3, -0.0, -2.5]
  let u16 ← Js.Uint16Array.ofArray #[0, 65535]
  let u32 ← Js.Uint32Array.ofArray #[0, 4294967295]
  let data ← Js.Uint8Array.ofBytes bytes
  let clamped ← Js.Uint8ClampedArray.ofBytes (← Js.Uint8Array.toBytes data)
  let buffer ← Js.ArrayBuffer.ofBytes (← Js.Uint8ClampedArray.toBytes clamped)
  let restored ← Js.Uint8Array.ofBytes (← Js.ArrayBuffer.toBytes buffer)
  let copiedFloats ← Js.Float32Array.ofArray (← Js.Float32Array.toArray floats)
  let copiedU16 ← Js.Uint16Array.ofArray (← Js.Uint16Array.toArray u16)
  let copiedU32 ← Js.Uint32Array.ofArray (← Js.Uint32Array.toArray u32)
  Js.Array.ofArray #[
    Js.erase copiedFloats, Js.erase copiedU16, Js.erase copiedU32,
    Js.erase data, Js.erase clamped, Js.erase buffer, Js.erase restored
  ]

@[vir_export]
public def bufferViewBytes (value : @& Js Js.Uint16Array) : RuntimeM ByteArray :=
  Js.Uint16Array.toBytes value

@[vir_export]
public def inspectDrawingEvents (pointer wheel : @& Js Event) : DomM (Js.Array Js.Any.Value) := do
  let some pointer ← Js.Nullable.toOption (← PointerEvent.fromEventNullable pointer)
    | return ← Js.Array.empty
  let some wheel ← Js.Nullable.toOption (← WheelEvent.fromEventNullable wheel)
    | return ← Js.Array.empty
  Js.Array.ofArray #[
    Js.erase (← PointerEvent.getClientX pointer), Js.erase (← PointerEvent.getClientY pointer),
    Js.erase (← PointerEvent.getButtons pointer), Js.erase (← PointerEvent.getPointerId pointer),
    Js.erase (← WheelEvent.getDeltaX wheel), Js.erase (← WheelEvent.getDeltaY wheel),
    Js.erase (← WheelEvent.getCtrlKey wheel), Js.erase (← Window.getDevicePixelRatio (← Window.current))
  ]

end Vir.Resources.Test

namespace Vir.Resources.Test

@[vir_export]
public def canvasDrawing (canvas : @& Js HTMLCanvasElement) : DomM (Js.Array Js.Any.Value) := do
  let some ctx ← Js.Nullable.toOption (← HTMLCanvasElement.getContext2D canvas)
    | return ← Js.Array.empty
  let zero ← JsValue.ofFloat 0
  let one ← JsValue.ofFloat 1
  let two ← JsValue.ofFloat 2
  let red ← JsValue.ofString "#ff0000"
  let green ← JsValue.ofString "#00ff00"
  let gradient ← CanvasRenderingContext2D.createLinearGradient ctx zero zero one zero
  CanvasGradient.addColorStop gradient zero red
  CanvasGradient.addColorStop gradient one red
  CanvasRenderingContext2D.save ctx
  CanvasRenderingContext2D.setTransform ctx (← Js.Array.ofFloats #[1, 0, 0, 1, 1, 0])
  CanvasRenderingContext2D.scale ctx two one
  let path ← Path2D.create
  Path2D.rect path zero zero one one
  CanvasRenderingContext2D.clipPath ctx path (← JsValue.ofString "nonzero")
  CanvasRenderingContext2D.setFillStyle ctx (CanvasGradient.toStyle gradient)
  CanvasRenderingContext2D.fillRect ctx zero zero two one
  CanvasRenderingContext2D.restore ctx
  let radial ← CanvasRenderingContext2D.createRadialGradient ctx (← Js.Array.ofFloats #[0, 0, 0, 0, 0, 1])
  CanvasGradient.addColorStop radial zero green
  CanvasGradient.addColorStop radial one green
  CanvasRenderingContext2D.setFillStyle ctx (CanvasGradient.toStyle radial)
  CanvasRenderingContext2D.beginPath ctx
  CanvasRenderingContext2D.roundRect ctx (← Js.Array.ofFloats #[0, 0, 1, 1]) zero
  CanvasRenderingContext2D.fill ctx
  let image ← CanvasRenderingContext2D.createImageData ctx one one
  CanvasRenderingContext2D.putImageData ctx image two one
  let pixels ← Js.Uint8ClampedArray.ofBytes (ByteArray.mk #[0, 0, 255, 255])
  let blueImage ← ImageData.create pixels one one
  CanvasRenderingContext2D.putImageData ctx blueImage zero one
  CanvasRenderingContext2D.drawImage ctx (HTMLCanvasElement.toImageSource canvas)
    (← Js.Array.ofFloats #[0, 1, 1, 1, 1, 1, 1, 1])
  let bytes ← CanvasRenderingContext2D.getImageData ctx zero zero (← HTMLCanvasElement.getWidth canvas) two
  let bytes ← ImageData.getRGBA8Data bytes
  let sourceCopy ← CanvasRenderingContext2D.getImageData ctx zero one one one
  let sourcePixels ← ImageData.getRGBA8Data sourceCopy
  let encoded ← HTMLCanvasElement.toDataURL canvas
  Js.Array.ofArray #[Js.erase bytes, Js.erase sourcePixels, Js.erase encoded]

@[vir_export]
public def svgDrawing (mount : @& Js Element) : DomM (Js.Array Js.Any.Value) := do
  let doc ← Document.current
  let ns ← Js.Nullable.ofJs (← JsValue.ofString "http://www.w3.org/2000/svg")
  let svgElement ← Document.createElementNS doc ns (← JsValue.ofString "svg")
  let rectElement ← Document.createElementNS doc ns (← JsValue.ofString "rect")
  let some svg ← Js.Nullable.toOption (← SVGElement.fromElementNullable svgElement)
    | return ← Js.Array.empty
  let some rect ← Js.Nullable.toOption (← SVGElement.fromElementNullable rectElement)
    | return ← Js.Array.empty
  let some root ← Js.Nullable.toOption (← SVGSVGElement.fromSVGElementNullable svg)
    | return ← Js.Array.empty
  let some shape ← Js.Nullable.toOption (← SVGGraphicsElement.fromSVGElementNullable rect)
    | return ← Js.Array.empty
  Element.setAttribute svgElement (← JsValue.ofString "viewBox") (← JsValue.ofString "0 0 20 30")
  Element.setAttribute rectElement (← JsValue.ofString "x") (← JsValue.ofString "2")
  Element.setAttribute rectElement (← JsValue.ofString "y") (← JsValue.ofString "3")
  Element.setAttribute rectElement (← JsValue.ofString "width") (← JsValue.ofString "5")
  Element.setAttribute rectElement (← JsValue.ofString "height") (← JsValue.ofString "7")
  Element.replaceChildren svgElement (← Js.Array.ofArray #[NodeOrText.ofNode (Element.toNode rectElement)])
  Element.replaceChildren mount (← Js.Array.ofArray #[NodeOrText.ofNode (Element.toNode svgElement)])
  let viewBox ← SVGAnimatedRect.getBaseVal (← SVGSVGElement.getViewBox root)
  let bbox ← SVGGraphicsElement.getBBox shape
  Js.Array.ofArray #[
    Js.erase svg, Js.erase rect, Js.erase (← DOMRect.getWidth viewBox), Js.erase (← DOMRect.getHeight viewBox),
    Js.erase (← DOMRect.getX bbox), Js.erase (← DOMRect.getY bbox),
    Js.erase (← DOMRect.getWidth bbox), Js.erase (← DOMRect.getHeight bbox)
  ]

end Vir.Resources.Test
