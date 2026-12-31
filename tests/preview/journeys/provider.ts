import { type Request, Response } from "miniflare";

export const reply = "Saved resilient to Practice.";
export const question = "Add resilient to my words with the translation стойкий.";

// The provider streams one real tool call. The Worker executes it and requests a follow-up.
export async function chatCompletion(request: Request) {
  const { model, messages } = await request.json() as { model: string; messages: { role: string }[] };
  const followUp = messages.at(-1)?.role === "tool";
  const delta = followUp ? { content: reply } : {
    tool_calls: [{
      index: 0, id: "local-add-word", type: "function",
      function: {
        name: "add_phrases",
        arguments: JSON.stringify({ phrases: [{ text: "resilient", translation: "стойкий" }] }),
      },
    }],
  };
  const chunks = [
    { delta: { role: "assistant" }, finish_reason: null },
    { delta, finish_reason: null },
    { delta: {}, finish_reason: followUp ? "stop" : "tool_calls" },
  ].map(choice => JSON.stringify({
    id: followUp ? "local-answer" : "local-tool",
    object: "chat.completion.chunk", model, created: Math.floor(Date.now() / 1000),
    choices: [{ index: 0, ...choice }],
  }));
  return new Response([...chunks, "[DONE]"].map(data => `data: ${data}\n\n`).join(""), {
    headers: { "content-type": "text/event-stream" },
  });
}
