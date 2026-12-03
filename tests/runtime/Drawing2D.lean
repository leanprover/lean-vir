/-
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
-/

module

meta import Vir.Attributes
public import Vir.Browser

open Lean.Vir Lean.Vir.Browser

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

private def svgCoordinates (rect : Js SVGRect) : DomM (Js.Array Float) :=
  do Js.Array.ofArray #[
    ← SVGRect.getX rect, ← SVGRect.getY rect, ← SVGRect.getWidth rect, ← SVGRect.getHeight rect
  ]

@[vir_export]
public def svgDrawing (mount : @& Js Element) : DomM (Js.Array Js.Any.Value) := do
  let doc ← Document.current
  let ns := Js.Nullable.ofJs (← JsValue.ofString "http://www.w3.org/2000/svg")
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
  let viewBoxAttr ← JsValue.ofString "viewBox"
  Element.setAttribute svgElement viewBoxAttr (← JsValue.ofString "1 4 20 30")
  Element.setAttribute rectElement (← JsValue.ofString "x") (← JsValue.ofString "2")
  Element.setAttribute rectElement (← JsValue.ofString "y") (← JsValue.ofString "3")
  Element.setAttribute rectElement (← JsValue.ofString "width") (← JsValue.ofString "5")
  Element.setAttribute rectElement (← JsValue.ofString "height") (← JsValue.ofString "7")
  Element.replaceChildren svgElement (← Js.Array.ofArray #[NodeOrText.ofNode (Element.toNode rectElement)])
  Element.replaceChildren mount (← Js.Array.ofArray #[NodeOrText.ofNode (Element.toNode svgElement)])
  let viewBox ← SVGAnimatedRect.getBaseVal (← SVGSVGElement.getViewBox root)
  let bbox ← SVGGraphicsElement.getBBox shape
  let original ← svgCoordinates viewBox
  let bounds ← svgCoordinates bbox
  Element.setAttribute svgElement viewBoxAttr (← JsValue.ofString "6 8 40 50")
  let updated ← svgCoordinates viewBox
  Js.Array.ofArray #[
    Js.erase svg, Js.erase rect, Js.erase viewBox,
    Js.erase original, Js.erase bounds, Js.erase updated
  ]

end Vir.Resources.Test
