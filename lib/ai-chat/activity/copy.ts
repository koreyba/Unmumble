import type english from "../../../locales/en.json";
import type { ActivityGroup } from "./contract.ts";

type MessageId = keyof typeof english;

export const activityCopy = {
  waiting: [
    "chat.preparing", "chat.activity.scratch", "chat.activity.warmup",
    "chat.activity.gears", "chat.activity.humanity",
  ],
  thinking: ["chat.activity.ponder", "chat.activity.scratch", "chat.activity.thought", "chat.activity.dots"],
  vocabulary: ["chat.activity.vocabulary"],
  progress: ["chat.activity.progress"],
  tool: ["chat.activity.tool"],
  exercise: ["chat.activity.brew", "chat.activity.mix", "chat.activity.spell"],
  checking: ["chat.activity.inspect"],
  writing: ["chat.activity.words"],
  finishing: ["chat.activity.touch"],
} satisfies Record<ActivityGroup, readonly [MessageId, ...MessageId[]]>;

// A head scratch can be a waiting or thinking caption. Only its drawing changes.
export function activityIconFor(phase: ActivityGroup, phrase: MessageId): ActivityGroup {
  return phrase === "chat.activity.scratch" ? "waiting" : phase;
}
