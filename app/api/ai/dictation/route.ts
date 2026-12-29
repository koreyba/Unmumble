import { env } from "cloudflare:workers";
import { getCurrentUser, unauthorizedResponse } from "@/lib/auth";
import { AI_CHAT_MESSAGE_MAX_CHARACTERS, hasSameOrigin, readBoundedJsonObject } from "@/lib/ai-chat/contracts";
import { noStoreJson } from "@/lib/ai-chat/http";
import { enforceDictationRateLimit } from "@/lib/ai-chat/rate-limit";
import { getAiChatRateLimitBindings } from "@/lib/ai-chat/server-config";
import { decodeAudio, MAX_BODY_BYTES } from "@/lib/dictation/audio";
import { getDictationProvider } from "@/lib/dictation/provider";

export const dynamic = "force-dynamic";

function reject(status: number) {
  return noStoreJson({ error: "dictation_failed" }, { status });
}

export async function POST(request: Request) {
  const user = await getCurrentUser(request);
  if (!user) return unauthorizedResponse();
  if (!hasSameOrigin(request)) return reject(403);
  if (!/^application\/json(?:;|$)/i.test(request.headers.get("content-type") ?? "")) return reject(415);
  const provider = getDictationProvider(env);
  if (!provider) return reject(503);
  const admission = await enforceDictationRateLimit({
    userId: user.subject, ...getAiChatRateLimitBindings(),
  });
  if (!admission.ok) return reject(admission.error.status);

  const payload = await readBoundedJsonObject(request, MAX_BODY_BYTES);
  if (!payload.ok) return reject(payload.error.status);
  const pcm = decodeAudio(payload.value.audio);
  if (!pcm || Object.keys(payload.value).length !== 1) return reject(400);

  const timeout = AbortSignal.timeout(20_000);
  try {
    const signal = AbortSignal.any([request.signal, timeout]);
    const text = (await provider.transcribe(pcm, signal)).trim();
    if (!text || text.length > AI_CHAT_MESSAGE_MAX_CHARACTERS) return reject(422);
    return noStoreJson({ text });
  } catch {
    // Never echo or log upstream errors, which may contain the input.
    return reject(timeout.aborted ? 504 : 502);
  }
}
