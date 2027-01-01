import type english from "../../../locales/en.json";
import type { ActivityGroup, ChatActivity } from "./contract.ts";

type MessageId = keyof typeof english;

// Screen readers get one stable, descriptive announcement per real action.
export const activityLabels = {
  waiting: "chat.preparing",
  thinking: "chat.activity.ponder",
  tool: "chat.activity.importing",
  exercise: "chat.activity.creating",
  checking: "chat.activity.reviewing",
  writing: "chat.responding",
} satisfies Record<ChatActivity, MessageId>;

export const activityCopy = {
  waiting: [
    "chat.activity.humanity", "chat.activity.anticipation", "chat.activity.trouble",
    "chat.activity.seriousFace", "chat.activity.panic", "chat.activity.control",
    "chat.activity.tea", "chat.activity.sleeves", "chat.activity.geniusMode",
    "chat.activity.kitty", "chat.activity.trick", "chat.activity.lostGenius",
    "chat.activity.lunch", "chat.activity.proud", "chat.activity.world",
  ],
  thinking: [
    "chat.activity.scratch", "chat.activity.thought", "chat.activity.muse",
    "chat.activity.pros", "chat.activity.brow", "chat.activity.dive",
    "chat.activity.leftBrain", "chat.activity.commonSense", "chat.activity.owl",
    "chat.activity.creak", "chat.activity.yesNo", "chat.activity.idea",
    "chat.activity.neurons", "chat.activity.deep", "chat.activity.logic",
    "chat.activity.bite",
  ],
  tool: [
    "chat.activity.tool", "chat.activity.minions", "chat.activity.screwdriver",
    "chat.activity.bolts", "chat.activity.forge", "chat.activity.hardHat",
    "chat.activity.coffee", "chat.activity.tape", "chat.activity.sparks",
    "chat.activity.pretty", "chat.activity.solder", "chat.activity.socket",
    "chat.activity.boltWords", "chat.activity.drawers", "chat.activity.crew",
    "chat.activity.toolbox", "chat.activity.noise", "chat.activity.manual",
    "chat.activity.flashlight",
  ],
  exercise: [
    "chat.activity.brew", "chat.activity.alchemy", "chat.activity.mix",
    "chat.activity.spell", "chat.activity.marinate", "chat.activity.toTaste",
    "chat.activity.mischief", "chat.activity.tame", "chat.activity.hissing",
    "chat.activity.cauldron", "chat.activity.quiz", "chat.activity.delivery",
    "chat.activity.stir", "chat.activity.oven", "chat.activity.dragon",
    "chat.activity.teacher", "chat.activity.burnt", "chat.activity.recipe",
  ],
  checking: [
    "chat.activity.inspect", "chat.activity.glasses", "chat.activity.redPen",
    "chat.activity.detective", "chat.activity.interrogate", "chat.activity.stories",
    "chat.activity.jury", "chat.activity.cheatSheet", "chat.activity.lawyer",
    "chat.activity.eyes", "chat.activity.clever", "chat.activity.magnifier",
    "chat.activity.panel", "chat.activity.doubleCheck", "chat.activity.textbook",
    "chat.activity.stamp", "chat.activity.judge",
  ],
  writing: [
    "chat.activity.words", "chat.activity.handwriting", "chat.activity.pixels",
    "chat.activity.robot", "chat.activity.smoke", "chat.activity.caps",
    "chat.activity.sentence", "chat.activity.fluff", "chat.activity.human",
    "chat.activity.novel", "chat.activity.poet", "chat.activity.commas",
    "chat.activity.spaces", "chat.activity.smaller", "chat.activity.juggle",
    "chat.activity.intro", "chat.activity.comb", "chat.activity.drama",
  ],
} as const satisfies Record<ChatActivity, readonly [MessageId, ...MessageId[]]>;

export type ActivityPhrase = typeof activityCopy[ChatActivity][number];

export function activityIconFor(phase: ChatActivity, phrase: ActivityPhrase): ActivityGroup {
  return phrase === "chat.activity.scratch" ? "waiting" : phase;
}
