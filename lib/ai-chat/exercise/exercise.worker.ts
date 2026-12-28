import { createExercise } from "./runtime.ts";
import type { ExerciseRequest } from "./protocol.ts";

// One private, disposable worker per open exercise. No window message listener.
let session: Awaited<ReturnType<typeof createExercise>> | undefined;
self.onmessage = async ({ data }: MessageEvent<ExerciseRequest>) => {
  try {
    if ("source" in data) {
      if (session) throw new Error("Already initialized");
      session = await createExercise(data.source);
      self.postMessage({ nodes: session.nodes });
    } else {
      if (!session) throw new Error("No exercise");
      self.postMessage(session.act(data));
    }
  } catch {
    // Don't log student input or pass guest exceptions back to the page.
    self.postMessage(null);
  }
};
