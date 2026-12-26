# Web Workers from Lean

`Vir.Browser.Workers` exposes native `Worker`, `MessageChannel`,
`MessagePort`, `MessageEvent`, and `ErrorEvent` handles and is re-exported by
`Vir.Browser`. Worker scripts remain ordinary browser scripts. VIR does not
add a worker scheduler or own application playback policy.

Workers use the browser's structured-clone rules. Pass native values in the
message, and supply a native transfer list when ownership should move. A
transfer detaches the sender's `ArrayBuffer`; it does not copy its bytes.
Converting a Lean `ByteArray` to a native buffer with
`Js.ArrayBuffer.ofBytes` makes one owned copy before the browser transfer.

```lean
import Vir.Browser

open Lean.Vir Lean.Vir.Browser
open scoped Lean.Vir.Js

def startTileWorker (url : Js.String) (pixels : ByteArray) : DomM Worker := do
  let worker ← Worker.createModule url
  let buffer ← Js.ArrayBuffer.ofBytes pixels
  let payload ← Js.Object.empty
  payload.set (← js#"kind") (← js#"render")
  payload.set (← js#"pixels") buffer
  let transfer : TransferList ← js#[Js.erase buffer]
  Worker.postMessageWithTransfer worker (Js.erase payload) transfer
  return worker

def stopTileWorker (worker : Worker) : DomM Unit :=
  Worker.terminate worker
```

Use the native `addEventListener` API for worker events. The generated event
map gives `message` and `messageerror` callbacks a `MessageEvent`. Inside an
effect callback that receives a native `signal`, pass it to each listener so
the browser removes both registrations when that effect ends:

```lean
worker.addEventListener "message" (signal := signal) fun (event : MessageEvent) => do
  let data ← MessageEvent.getData event
  processMessage data

worker.addEventListener "messageerror" (signal := signal) fun (event : MessageEvent) =>
  reportUnclonableMessage event
```

The caller owns each worker and port. Listener cancellation removes that
listener; it does not terminate a worker or close a port. Call
`Worker.terminate worker` when work should stop immediately, and
`MessagePort.close port` when a channel endpoint is no longer needed. Worker
termination does not run Lean cleanup in that worker.

The native `error` event reports script loading and worker failures. Its
general event view can be narrowed with `event.as? ErrorEvent` before calling
`ErrorEvent.getMessage`. `MessagePort` uses the same event API;
call `MessagePort.start port` after registering listeners, as in JavaScript.

The application owns message freshness. Give each render a generation or job
ID, ignore results whose ID is no longer current, and call `Worker.terminate`
for a hard stop. Termination discards work without running Lean cleanup in
that worker, so use it for work whose result is no longer needed; restart by
making a fresh worker and posting a new job.

When using `prepareProgramAssets`, `PreparedProgramAssets.share()` creates a
one-shot `MessagePort` carrying the prepared program to a worker. This is the
worker handoff described in
[resource lifetime](../reference/RESOURCE_LIFETIME.md#owned-programs-from-in-memory-bytes)
and introduced with the prepared-runtime sharing API in
[#415](https://github.com/leanprover/lean-vir/pull/415). Transfer that port in
the worker-start message's transfer list, then have the worker call
`createProgram({ prepared: port })`. Each worker gets an independent program
instance and host state. Reuse the prepared assets to create another port for a
restart. See [resource lifecycle](../reference/RESOURCE_LIFETIME.md) for
ownership and cancellation details.

The browser resource test exercises a Lean-generated Mandelbrot RGBA tile
inside a worker, transfers the returned pixel buffer, filters an older job,
terminates a worker during a large computation, and restarts with a fresh
prepared handoff.
