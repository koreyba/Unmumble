import type { PracticeRating } from "./vocabulary/fsrs-engine.ts";

type ReviewExample = {
  id: string;
  text: string;
  /** Message id: the meaning is shown in the interface language. */
  translation: string;
  context: string;
  history: ReadonlyArray<readonly [daysAgo: number, rating: PracticeRating]>;
};

/** Histories are relative to today, so a first visit always finds words that are due, struggling and upcoming. */
export const REVIEW_EXAMPLES: readonly ReviewExample[] = [
  {
    id: "example-run-into",
    text: "run into",
    translation: "repeat.exampleRunInto",
    context: "I ran into an old friend at the airport.",
    history: [[9, "good"], [7, "again"], [5, "again"]],
  },
  {
    id: "example-figure-out",
    text: "figure out",
    translation: "repeat.exampleFigureOut",
    context: "I can't figure out how this works.",
    history: [[6, "good"], [4, "good"]],
  },
  {
    id: "example-put-off",
    text: "put off",
    translation: "repeat.examplePutOff",
    context: "Stop putting off that phone call.",
    history: [[2, "good"]],
  },
  {
    id: "example-get-rid-of",
    text: "get rid of",
    translation: "repeat.exampleGetRidOf",
    context: "We finally got rid of the old couch.",
    history: [[3, "good"], [1, "good"]],
  },
  {
    id: "example-look-forward-to",
    text: "look forward to",
    translation: "repeat.exampleLookForwardTo",
    context: "I'm looking forward to the weekend.",
    history: [[6, "good"], [4, "good"], [1, "good"]],
  },
];
