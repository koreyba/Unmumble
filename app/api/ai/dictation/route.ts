import { env } from "cloudflare:workers";
import { getCurrentUser, unauthorizedResponse } from "@/lib/auth";
import { AI_CHAT_MESSAGE_MAX_CHARACTERS } from "@/lib/ai-chat/contracts";
import { hasJsonContentType, hasSameOrigin, readBoundedJsonObject } from "@/lib/http/request";
import { noStoreJson } from "@/lib/ai-chat/http";
import { enforceDictationRateLimit } from "@/lib/ai-chat/rate-limit";
import { getAiChatRateLimitBindings } from "@/lib/ai-chat/server-config";
import { decodeAudio, MAX_BODY_BYTES } from "@/lib/dictation/audio";
import { getDictationProvider } from "@/lib/dictation/provider";
import { recordDictation } from "@/lib/dictation/usage";

export const dynamic = "force-dynamic";

function reject(status: number) {
  return noStoreJson({ error: "dictation_failed" }, { status });
}

export async function POST(request: Request) {
  const user = await getCurrentUser(request);
  if (!user) return unauthorizedResponse();
  if (!hasSameOrigin(request)) return reject(403);
  if (!hasJsonContentType(request)) return reject(415);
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
    // Even an empty or unusable result consumed provider time.
    const voiceMessageId = await recordDictation(env.DB, user.subject, pcm.byteLength / 2, provider.microUsdPerMinute);
    if (!text || text.length > AI_CHAT_MESSAGE_MAX_CHARACTERS) return reject(422);
    return noStoreJson({ text, voiceMessageId });
  } catch {
    // Never echo or log upstream errors, which may contain the input.
    return reject(timeout.aborted ? 504 : 502);
  }
}
