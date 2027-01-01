import { env, InferenceSession, Tensor } from "onnxruntime-web/wasm";
import { kokoroFiles } from "./assets.ts";
import { readAsset, wasm } from "./browser.ts";

async function open(cache: Cache) {
  env.wasm.numThreads = 1;
  env.wasm.wasmBinary = await readAsset(cache, wasm);
  const parts = kokoroFiles.filter(file => file.name.startsWith("model."));
  const bytes = new Uint8Array(parts.reduce((sum, file) => sum + file.size, 0));
  let offset = 0;
  for (const part of parts) {
    bytes.set(new Uint8Array(await readAsset(cache, part)), offset);
    offset += part.size;
  }
  return InferenceSession.create(bytes, {
    executionProviders: ["wasm"], enableCpuMemArena: false, enableMemPattern: false,
  });
}

let session: InferenceSession | undefined;

export async function infer(cache: Cache, style: Float32Array, speed: number, chunks: number[][]) {
  session ??= await open(cache);
  for (const [index, ids] of chunks.entries()) {
    const input = BigInt64Array.from([0, ...ids, 0], BigInt);
    const output = await session.run({
      input_ids: new Tensor("int64", input, [1, input.length]),
      style: new Tensor("float32", style.subarray(ids.length * 256, (ids.length + 1) * 256), [1, 256]),
      speed: new Tensor("float32", Float32Array.of(speed), [1]),
    });
    const audio = output[session.outputNames[0]].data;
    if (!(audio instanceof Float32Array) || !audio.length) throw new Error("Missing speech");
    self.postMessage({ audio, progress: (index + 1) / chunks.length }, { transfer: [audio.buffer] });
    for (const tensor of Object.values(output)) tensor.dispose();
  }
}
