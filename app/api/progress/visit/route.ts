import { getD1 } from "@/db";
import { recordVisit } from "@/lib/progress/store";
import { privateJson, readTimeZone } from "../../practice-memory/shared";
import { readProgressWrite } from "../write";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const input = await readProgressWrite(request);
  if (input instanceof Response) return input;
  const zone = readTimeZone(input.payload.timeZone);
  if (!zone.ok || Object.keys(input.payload).length !== 1 || !("timeZone" in input.payload)) {
    return privateJson({ error: "Provide a valid timeZone." }, 400);
  }
  try {
    const date = await recordVisit(getD1(), input.userId, zone.value, new Date());
    return privateJson({ date });
  } catch {
    return privateJson({ error: "Could not record visit." }, 500);
  }
}
