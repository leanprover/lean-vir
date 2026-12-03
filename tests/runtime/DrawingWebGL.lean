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
public def webglMatrixEnums : Array Float :=
  #[WebGL2RenderingContext.FLOAT_MAT2x3, WebGL2RenderingContext.FLOAT_MAT2x4,
    WebGL2RenderingContext.FLOAT_MAT3x2, WebGL2RenderingContext.FLOAT_MAT3x4,
    WebGL2RenderingContext.FLOAT_MAT4x2, WebGL2RenderingContext.FLOAT_MAT4x3]

private def drawingError (message : String) : DomM (Js.Array Js.Any.Value) :=
  do Js.Array.ofArray #[Js.erase (← JsValue.ofString message)]

private def withWebGLObject {α : Type} (label : String)
    (acquire : DomM (Js.Nullable α)) (release : Js.Nullable α → DomM Unit)
    (use : Js α → DomM (Js.Array Js.Any.Value)) : DomM (Js.Array Js.Any.Value) := do
  let handle ← acquire
  let some object ← Js.Nullable.toOption handle
    | drawingError s!"WebGL allocation failed: {label}"
  tryFinally (use object) (release handle)

private def drawTriangle (canvas : Js HTMLCanvasElement) (gl : Js WebGL2RenderingContext)
    (vertex fragment : Js WebGLShader) (program : Js WebGLProgram) (buffer : Js WebGLBuffer)
    (vao : Js WebGLVertexArrayObject) : DomM (Js.Array Js.Any.Value) := do
  WebGL2RenderingContext.shaderSource gl vertex (← JsValue.ofString
    "#version 300 es\nin vec2 position;\nuniform mat4 transform;\nvoid main() { gl_Position = transform * vec4(position, 0.0, 1.0); }")
  WebGL2RenderingContext.shaderSource gl fragment (← JsValue.ofString
    "#version 300 es\nprecision highp float;\nuniform vec4 paint;\nout vec4 color;\nvoid main() { color = paint; }")
  WebGL2RenderingContext.compileShader gl vertex
  WebGL2RenderingContext.compileShader gl fragment
  let compileStatus ← JsValue.ofFloat WebGL2RenderingContext.COMPILE_STATUS
  let vertexCompiled ← WebGL2RenderingContext.getShaderParameter gl vertex compileStatus
  let fragmentCompiled ← WebGL2RenderingContext.getShaderParameter gl fragment compileStatus
  WebGL2RenderingContext.attachShader gl program vertex
  WebGL2RenderingContext.attachShader gl program fragment
  WebGL2RenderingContext.linkProgram gl program
  let linked ← WebGL2RenderingContext.getProgramParameter gl program (← JsValue.ofFloat WebGL2RenderingContext.LINK_STATUS)
  let logs ← Js.Array.ofArray #[
    ← WebGL2RenderingContext.getShaderInfoLog gl vertex,
    ← WebGL2RenderingContext.getShaderInfoLog gl fragment,
    ← WebGL2RenderingContext.getProgramInfoLog gl program
  ]
  WebGL2RenderingContext.useProgram gl (Js.Nullable.ofJs program)
  let target ← JsValue.ofFloat WebGL2RenderingContext.ARRAY_BUFFER
  WebGL2RenderingContext.bindVertexArray gl (Js.Nullable.ofJs vao)
  WebGL2RenderingContext.bindBuffer gl target (Js.Nullable.ofJs buffer)
  let points ← Js.Float32Array.ofArray #[-0.8, -0.8, 0.8, -0.8, 0, 0.8]
  WebGL2RenderingContext.bufferData gl target (Js.Float32Array.toView points) (← JsValue.ofFloat WebGL2RenderingContext.STATIC_DRAW)
  let position ← WebGL2RenderingContext.getAttribLocation gl program (← JsValue.ofString "position")
  let falseValue ← JsValue.ofBool false
  let zero ← JsValue.ofFloat 0
  let one ← JsValue.ofFloat 1
  WebGL2RenderingContext.enableVertexAttribArray gl position
  WebGL2RenderingContext.vertexAttribPointer gl position (← JsValue.ofFloat WebGL2RenderingContext.FLOAT) falseValue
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
  WebGL2RenderingContext.clear gl (← JsValue.ofFloat WebGL2RenderingContext.COLOR_BUFFER_BIT)
  WebGL2RenderingContext.drawArrays gl (← JsValue.ofFloat WebGL2RenderingContext.TRIANGLES) zero (← JsValue.ofFloat 3)
  let center ← Js.Uint8Array.create (← JsValue.ofFloat 4)
  let corner ← Js.Uint8Array.create (← JsValue.ofFloat 4)
  let format ← JsValue.ofFloat WebGL2RenderingContext.RGBA
  let pixelType ← JsValue.ofFloat WebGL2RenderingContext.UNSIGNED_BYTE
  WebGL2RenderingContext.readPixels gl (← Js.Array.ofFloats #[16, 16, 1, 1]) format pixelType (Js.Uint8Array.toView center)
  WebGL2RenderingContext.readPixels gl (← Js.Array.ofFloats #[0, 31, 1, 1]) format pixelType (Js.Uint8Array.toView corner)
  let error ← WebGL2RenderingContext.getError gl
  WebGL2RenderingContext.useProgram gl (← Js.Nullable.null)
  WebGL2RenderingContext.bindVertexArray gl (← Js.Nullable.null)
  WebGL2RenderingContext.bindBuffer gl target (← Js.Nullable.null)
  Js.Array.ofArray #[
    vertexCompiled, fragmentCompiled, linked, Js.erase logs, Js.erase error,
    Js.erase center, Js.erase corner
  ]

@[vir_export]
public def webglTriangle (canvas : @& Js HTMLCanvasElement) : DomM (Js.Array Js.Any.Value) := do
  let some gl ← Js.Nullable.toOption (← HTMLCanvasElement.getContextWebGL2 canvas)
    | drawingError "WebGL2 unavailable"
  let vertexKind ← JsValue.ofFloat WebGL2RenderingContext.VERTEX_SHADER
  let fragmentKind ← JsValue.ofFloat WebGL2RenderingContext.FRAGMENT_SHADER
  withWebGLObject "vertex shader" (WebGL2RenderingContext.createShader gl vertexKind)
      (WebGL2RenderingContext.deleteShader gl) fun vertex =>
    withWebGLObject "fragment shader" (WebGL2RenderingContext.createShader gl fragmentKind)
        (WebGL2RenderingContext.deleteShader gl) fun fragment =>
      withWebGLObject "program" (WebGL2RenderingContext.createProgram gl)
          (WebGL2RenderingContext.deleteProgram gl) fun program =>
        withWebGLObject "buffer" (WebGL2RenderingContext.createBuffer gl)
            (WebGL2RenderingContext.deleteBuffer gl) fun buffer =>
          withWebGLObject "vertex array" (WebGL2RenderingContext.createVertexArray gl)
              (WebGL2RenderingContext.deleteVertexArray gl) fun vao =>
            drawTriangle canvas gl vertex fragment program buffer vao

end Vir.Resources.Test
