import { caption, createTrainer, observeVideo } from "./trainer-harness.mjs";

export const videoId = "w66ecIT-Xkk";

export async function untimedMatch(t, options) {
  const trainer = await createTrainer(options);
  t.after(trainer.close);
  observeVideo(trainer, videoId, [caption("match", undefined, "A [[[matched phrase]]].", videoId)]);
  return trainer;
}

export async function accountMatch(t, posts) {
  return untimedMatch(t, {
    fetchImpl: async (url, options) => {
      if (url === "/api/videos" && options?.method === "POST") posts.push(JSON.parse(options.body));
      return signedInSession();
    },
  });
}

export async function signedInSession() {
  return { ok: true, json: async () => ({ user: { id: "listener" }, phrases: [], examples: [] }) };
}
