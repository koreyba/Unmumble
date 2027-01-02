import { env } from "cloudflare:workers";
import { getNativeLanguage } from "@/lib/native-language";
import { catalogForLanguage } from "@/lib/interface-locale";
import { getDictationProvider, usesTinyAsr } from "@/lib/dictation/provider";
import { getD1 } from "@/db";
import { getCurrentUser, unauthorizedResponse } from "@/lib/auth";
import {
  aiChatErrorResponse,
  readAiMutationPayload,
  readCreateChatPayload,
} from "@/lib/ai-chat/api-contracts";
import {
  aiChatRouteErrorResponse,
  noStoreJson,
  toPublicAiChatDetail,
} from "@/lib/ai-chat/http";
import { createChatWithVocabularyOpening } from "@/lib/ai-chat/chat-creation";
import { createAiChatRepository } from "@/lib/ai-chat/repository";
import { createVocabularyRepository } from "@/lib/vocabulary/repository";
import { isAiChatServerConfigured } from "@/lib/ai-chat/server-config";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const user = await getCurrentUser(request);
  if (!user) return unauthorizedResponse();
  try {
    const repository = createAiChatRepository(getD1());
    const [chats, nativeLanguage] = await Promise.all([
      repository.listChats(user.subject),
      getNativeLanguage(user.subject),
    ]);
    return noStoreJson({
      chats,
      nativeLanguage,
      generationConfigured: isAiChatServerConfigured(),
      // Older clients treat every provider string as an instruction to upload.
      dictationProvider: getDictationProvider(env)?.name ?? null,
      ...(usesTinyAsr(env) ? { localDictation: { model: "tinyasr-v10", native: nativeLanguage } } : {}),
    });
  } catch (error) {
    return aiChatRouteErrorResponse(error);
  }
}

export async function POST(request: Request) {
  const user = await getCurrentUser(request);
  if (!user) return unauthorizedResponse();
  const payload = await readAiMutationPayload(request, readCreateChatPayload);
  if (!payload.ok) return aiChatErrorResponse(payload.error);
  try {
    const db = getD1();
    const nativeLanguage = await getNativeLanguage(user.subject);
    const chat = await createChatWithVocabularyOpening({
      nativeLanguage,
      catalog: catalogForLanguage(nativeLanguage),
      chatRepository: createAiChatRepository(db),
      vocabularyRepository: createVocabularyRepository(db),
      userId: user.subject,
      targets: payload.value.targets,
    });
    return noStoreJson({ chat: toPublicAiChatDetail(chat) }, { status: 201 });
  } catch (error) {
    return aiChatRouteErrorResponse(error);
  }
}
