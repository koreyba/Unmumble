import type { TextStreamPart, ToolSet } from "ai";

function publicTokenCount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : undefined;
}

export function publicAiChatProviderStream(
  stream: ReadableStream<TextStreamPart<ToolSet>>,
  savedAnswer: () => string | undefined,
  previewText: boolean,
) {
  let finish: Extract<TextStreamPart<ToolSet>, { type: "finish" }> | undefined;
  const id = "text-1";
  let sent = 0;
  let stepStarted = false;
  let pending = "";
  let preview = previewText;

  return stream.pipeThrough(new TransformStream<
    TextStreamPart<ToolSet>,
    TextStreamPart<ToolSet>
  >({
    transform(part, controller) {
      switch (part.type) {
        case "start":
          controller.enqueue({ type: "start" });
          return;
        case "start-step":
          stepStarted = false;
          pending = "";
          return;
        case "text-delta": {
          if (!preview) return;
          // Match the saved answer's per-step trim and newlines. Hold trailing
          // whitespace, split backticks and any exercise source until committed.
          const raw = pending + part.text;
          const fence = raw.indexOf("```");
          if (fence >= 0) preview = false;
          const prefix = fence >= 0 ? raw.slice(0, fence) : raw.replace(/`{1,2}$/u, "");
          const trimmed = prefix.trimEnd();
          pending = raw.slice(trimmed.length);
          const value = (stepStarted ? trimmed : trimmed.trimStart()).replace(/\r\n?/gu, "\n");
          if (!value) return;
          const text = sent && !stepStarted ? "\n\n" + value : value;
          if (!sent) controller.enqueue({ type: "text-start", id });
          controller.enqueue({ type: "text-delta", id, text });
          sent += text.length;
          stepStarted = true;
          return;
        }
        case "finish":
          finish = {
            type: "finish",
            finishReason: part.finishReason,
            rawFinishReason: undefined,
            totalUsage: {
              inputTokens: publicTokenCount(part.totalUsage.inputTokens),
              inputTokenDetails: {
                noCacheTokens: publicTokenCount(part.totalUsage.inputTokenDetails.noCacheTokens),
                cacheReadTokens: publicTokenCount(part.totalUsage.inputTokenDetails.cacheReadTokens),
                cacheWriteTokens: publicTokenCount(part.totalUsage.inputTokenDetails.cacheWriteTokens),
              },
              outputTokens: publicTokenCount(part.totalUsage.outputTokens),
              outputTokenDetails: {
                textTokens: publicTokenCount(part.totalUsage.outputTokenDetails.textTokens),
                reasoningTokens: publicTokenCount(
                  part.totalUsage.outputTokenDetails.reasoningTokens,
                ),
              },
              totalTokens: publicTokenCount(part.totalUsage.totalTokens),
              raw: undefined,
            },
          };
          return;
        case "error":
          preview = false;
          controller.enqueue({ type: "error", error: part.error });
          return;
        case "abort":
          preview = false;
          controller.enqueue({ type: "abort" });
          return;
        default:
          // Tool calls, reasoning and private metadata stay on the server.
          return;
      }
    },
    flush(controller) {
      // The SDK awaits onEnd after the finish chunk, before closing its stream.
      if (!finish) return;
      const text = savedAnswer();
      if (finish.finishReason === "stop" && text && text.length > sent) {
        if (!sent) controller.enqueue({ type: "text-start", id });
        controller.enqueue({ type: "text-delta", id, text: text.slice(sent) });
        sent = text.length;
      }
      if (sent) controller.enqueue({ type: "text-end", id });
      // An earlier tool step can fail even when the last step reports success.
      if (previewText && !text && finish.finishReason === "stop") finish.finishReason = "error";
      controller.enqueue(finish);
    },
  }));
}

export function withConsumerCancellation<Chunk>(
  stream: ReadableStream<Chunk>,
  onCancelStart: () => void,
  onCancel: () => Promise<void>,
) {
  const reader = stream.getReader();
  return new ReadableStream<Chunk>({
    async pull(controller) {
      try {
        const next = await reader.read();
        if (next.done) controller.close();
        else controller.enqueue(next.value);
      } catch (error) {
        controller.error(error);
      }
    },
    async cancel(reason) {
      onCancelStart();
      const sourceCancellation = reader.cancel(reason).catch(() => undefined);
      const terminalCancellation = onCancel();
      await terminalCancellation;
      await sourceCancellation;
    },
  });
}
