import { getD1 } from "@/db";
import { getAuthenticatedUser, unauthorizedResponse } from "@/lib/auth";
import { reportReply } from "@/lib/ai-chat/reports";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const viewer = getAuthenticatedUser(request);
  if (!viewer) return unauthorizedResponse();
  return reportReply(request, getD1(), viewer.subject);
}
