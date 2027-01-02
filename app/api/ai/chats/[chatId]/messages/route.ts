import { learningLanguage, withLearningLanguage } from "@/lib/learning-context";
import { env } from "cloudflare:workers";
import { canStudy, studyUnavailable } from "@/lib/study-rollout";
import { billingForRequest } from "@/lib/subscriptions/plans";
import { reserve } from "@/lib/subscriptions/meter";
import { createUIMessageStreamResponse } from "ai";
import { getD1 } from "@/db";
import { agentTools } from "@/lib/agent-tools";
import { getCurrentUser, unauthorizedResponse } from "@/lib/auth";
import {
  aiChatErrorResponse,
  readAiMutationPayload,
  readGenerateMessagePayload,
} from "@/lib/ai-chat/api-contracts";
import { readBoundedText } from "@/lib/ai-chat/contracts";
import { aiChatRouteErrorResponse } from "@/lib/ai-chat/http";
import { recordAiChatOperationalEvent } from "@/lib/ai-chat/observability";
import { enforceAiChatGenerationRateLimit } from "@/lib/ai-chat/rate-limit";
import { createAiChatRepository } from "@/lib/ai-chat/repository";
import {
  getAiChatRateLimitBindings,
  getAiChatServerConfig,
} from "@/lib/ai-chat/server-config";
import { prepareAiChatGeneration } from "@/lib/ai-chat/service";
import { createAiChatToolTraceRepository } from "@/lib/ai-chat/tool-trace";

export const dynamic = "force-dynamic";

type ChatRouteContext = { params: Promise<{ chatId: string }> };

export async function POST(request: Request, context: ChatRouteContext) {
  const user = await getCurrentUser(request);
  if (!user) return unauthorizedResponse();
  const chatId = readBoundedText((await context.params).chatId, 120, { singleLine: true });
  if (!chatId.ok) return aiChatErrorResponse({ code: "not_found", status: 404 });
  const payload = await readAiMutationPayload(request, readGenerateMessagePayload);
  if (!payload.ok) return aiChatErrorResponse(payload.error);
  const url = new URL(request.url);
  const study = payload.value.study ?? learningLanguage();
  if (url.searchParams.has("study") && url.searchParams.get("study") !== study) {
    return aiChatErrorResponse({ code: "invalid_request", status: 400 });
  }
  // Native streaming requests may carry the course only in the JSON body.
  if (!canStudy(env, study, user.subject)) return studyUnavailable();
  const rateLimit = await enforceAiChatGenerationRateLimit({
    userId: user.subject,
    ...getAiChatRateLimitBindings(),
  });
  if (!rateLimit.ok) {
    recordAiChatOperationalEvent({
      event: "ai_chat_generation_rejected",
      errorCode: rateLimit.error.code,
    });
    return aiChatErrorResponse(rateLimit.error);
  }

  let releaseAllowance: (() => Promise<void>) | undefined;
  try {
    const db = getD1();
    const reservation = await reserve(billingForRequest(env, url), user.subject, "turns", 1, "pro");
    if (!reservation.ok) {
      return Response.json({ error: reservation.message, resetAt: reservation.resetAt,
        code: reservation.status === 403 ? "plan_required" : "quota_exhausted" },
        { status: reservation.status, headers: { "Cache-Control": "no-store" } });
    }
    releaseAllowance = () => reservation.release().catch(() => reservation.release())
      .catch(() => console.warn("Could not clean up chat allowance."));
    const repository = createAiChatRepository(db, { replySlotId: reservation.slot?.id });
    const generation = await withLearningLanguage(study, () => prepareAiChatGeneration({
      userId: user.subject,
      chatId: chatId.value,
      message: payload.value,
      serverConfig: getAiChatServerConfig(),
      chatRepository: repository,
      toolTraceRepository: createAiChatToolTraceRepository(db),
      sharedTools: agentTools({ db, user, origin: url.origin, canUseExamples: true }),
      timeZone: payload.value.timeZone,
      supportsChatAudio: payload.value.supportsChatAudio,
      previewText: request.headers.get("Accept") === "text/event-stream",
      abortSignal: request.signal,
      releaseAllowance,
      bindAllowance: reservation.slot?.bind,
    }));
    if (!generation.ok) {
      await releaseAllowance();
      return aiChatErrorResponse(generation.error);
    }
    releaseAllowance = undefined;
    return createUIMessageStreamResponse({
      stream: generation.stream,
      headers: { "Cache-Control": "no-store, no-transform" },
    });
  } catch (error) {
    await releaseAllowance?.();
    return aiChatRouteErrorResponse(error);
  }
}
