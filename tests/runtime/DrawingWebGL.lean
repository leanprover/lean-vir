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

private def glConstant (gl : Js WebGL2RenderingContext) (name : String) : DomM (Js Float) :=
  do WebGL2RenderingContext.getConstant gl (← JsValue.ofString name)

@[vir_export]
public def webglTriangle (canvas : @& Js HTMLCanvasElement) : DomM (Js.Array Js.Any.Value) := do
  let some gl ← Js.Nullable.toOption (← HTMLCanvasElement.getContextWebGL2 canvas)
    | return ← Js.Array.ofArray #[Js.erase (← JsValue.ofString "WebGL2 unavailable")]
  let vertexHandle ← WebGL2RenderingContext.createShader gl (← glConstant gl "VERTEX_SHADER")
  let fragmentHandle ← WebGL2RenderingContext.createShader gl (← glConstant gl "FRAGMENT_SHADER")
  let programHandle ← WebGL2RenderingContext.createProgram gl
  let bufferHandle ← WebGL2RenderingContext.createBuffer gl
  let vaoHandle ← WebGL2RenderingContext.createVertexArray gl
  let some vertex ← Js.Nullable.toOption vertexHandle
    | return ← Js.Array.empty
  let some fragment ← Js.Nullable.toOption fragmentHandle
    | return ← Js.Array.empty
  let some program ← Js.Nullable.toOption programHandle
    | return ← Js.Array.empty
  WebGL2RenderingContext.shaderSource gl vertex (← JsValue.ofString
    "#version 300 es\nin vec2 position;\nuniform mat4 transform;\nvoid main() { gl_Position = transform * vec4(position, 0.0, 1.0); }")
  WebGL2RenderingContext.shaderSource gl fragment (← JsValue.ofString
    "#version 300 es\nprecision highp float;\nuniform vec4 paint;\nout vec4 color;\nvoid main() { color = paint; }")
  WebGL2RenderingContext.compileShader gl vertex
  WebGL2RenderingContext.compileShader gl fragment
  let compileStatus ← glConstant gl "COMPILE_STATUS"
  let vertexCompiled ← WebGL2RenderingContext.getShaderParameter gl vertex compileStatus
  let fragmentCompiled ← WebGL2RenderingContext.getShaderParameter gl fragment compileStatus
  WebGL2RenderingContext.attachShader gl program vertex
  WebGL2RenderingContext.attachShader gl program fragment
  WebGL2RenderingContext.linkProgram gl program
  let linked ← WebGL2RenderingContext.getProgramParameter gl program (← glConstant gl "LINK_STATUS")
  let logs ← Js.Array.ofArray #[
    ← WebGL2RenderingContext.getShaderInfoLog gl vertex,
    ← WebGL2RenderingContext.getShaderInfoLog gl fragment,
    ← WebGL2RenderingContext.getProgramInfoLog gl program
  ]
  WebGL2RenderingContext.useProgram gl programHandle
  let target ← glConstant gl "ARRAY_BUFFER"
  WebGL2RenderingContext.bindVertexArray gl vaoHandle
  WebGL2RenderingContext.bindBuffer gl target bufferHandle
  let points ← Js.Float32Array.ofArray #[-0.8, -0.8, 0.8, -0.8, 0, 0.8]
  WebGL2RenderingContext.bufferData gl target (Js.Float32Array.toView points) (← glConstant gl "STATIC_DRAW")
  let position ← WebGL2RenderingContext.getAttribLocation gl program (← JsValue.ofString "position")
  let falseValue ← JsValue.ofBool false
  let zero ← JsValue.ofFloat 0
  let one ← JsValue.ofFloat 1
  WebGL2RenderingContext.enableVertexAttribArray gl position
  WebGL2RenderingContext.vertexAttribPointer gl position (← glConstant gl "FLOAT") falseValue
    (← Js.Array.ofFloats #[2, 0, 0])
  let transform ← WebGL2RenderingContext.getUniformLocation gl program (← JsValue.ofString "transform")
  let paint ← WebGL2RenderingContext.getUniformLocation gl program (← JsValue.ofString "paint")
  let matrix ← Js.Float32Array.ofArray #[1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
  WebGL2RenderingContext.uniformMatrix4fv gl transform falseValue matrix
  WebGL2RenderingContext.uniform4f gl paint (← Js.Array.ofFloats #[1, 0, 0, 1])
  let width ← HTMLCanvasElement.getWidth canvas
  let height ← HTMLCanvasElement.getHeight canvas
  WebGL2RenderingContext.viewport gl zero zero width height
  WebGL2RenderingContext.clearColor gl zero zero one one
  WebGL2RenderingContext.clear gl (← glConstant gl "COLOR_BUFFER_BIT")
  WebGL2RenderingContext.drawArrays gl (← glConstant gl "TRIANGLES") zero (← JsValue.ofFloat 3)
  let center ← Js.Uint8Array.create (← JsValue.ofFloat 4)
  let corner ← Js.Uint8Array.create (← JsValue.ofFloat 4)
  let format ← glConstant gl "RGBA"
  let pixelType ← glConstant gl "UNSIGNED_BYTE"
  WebGL2RenderingContext.readPixels gl (← Js.Array.ofFloats #[16, 16, 1, 1]) format pixelType (Js.Uint8Array.toView center)
  WebGL2RenderingContext.readPixels gl (← Js.Array.ofFloats #[0, 31, 1, 1]) format pixelType (Js.Uint8Array.toView corner)
  let error ← WebGL2RenderingContext.getError gl
  WebGL2RenderingContext.useProgram gl (← Js.Nullable.null)
  WebGL2RenderingContext.bindVertexArray gl (← Js.Nullable.null)
  WebGL2RenderingContext.bindBuffer gl target (← Js.Nullable.null)
  WebGL2RenderingContext.deleteVertexArray gl vaoHandle
  WebGL2RenderingContext.deleteBuffer gl bufferHandle
  WebGL2RenderingContext.deleteProgram gl programHandle
  WebGL2RenderingContext.deleteShader gl vertexHandle
  WebGL2RenderingContext.deleteShader gl fragmentHandle
  Js.Array.ofArray #[
    vertexCompiled, fragmentCompiled, linked, Js.erase logs, Js.erase error,
    Js.erase center, Js.erase corner
  ]

end Vir.Resources.Test
