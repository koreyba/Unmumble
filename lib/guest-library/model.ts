export const guestStatuses = ["pick", "to_learn", "learning_now", "learnt"] as const;
export type GuestPhraseStatus = (typeof guestStatuses)[number];
export type GuestExampleProvider = "youglish" | "tatoeba";

export type GuestCustomPhrase = {
  id: string;
  text: string;
  pattern: string;
  ipa: string;
  context: string;
  translation: string;
  status: GuestPhraseStatus;
  createdAt: string;
  updatedAt: string;
};

export type GuestSavedExample = {
  id: string;
  phraseId: string;
  provider: GuestExampleProvider;
  externalId: string;
  query: string;
  caption: string;
  accent: string;
  metadata: Record<string, string>;
  createdAt: string;
};

export type GuestSavedVideo = {
  id: string;
  videoId: string;
  originPhraseId: string;
  originQuery: string;
  restoreQuery: string;
  restoreAnchorTime: number;
  originCaption: string;
  language: string;
  accent: string;
  createdAt: string;
  updatedAt: string;
};

export type GuestLibraryState = {
  version: 2;
  statuses: Record<string, GuestPhraseStatus>;
  statusUpdatedAt: Record<string, string>;
  catalogTranslations: Record<string, string>;
  customPhrases: GuestCustomPhrase[];
  savedExamples: GuestSavedExample[];
  savedVideos: GuestSavedVideo[];
};

export type GuestPhraseInput = {
  text?: unknown;
  context?: unknown;
  translation?: unknown;
};

export type GuestExampleInput = {
  phraseId?: unknown;
  provider?: unknown;
  externalId?: unknown;
  query?: unknown;
  caption?: unknown;
  accent?: unknown;
  metadata?: unknown;
};

export type GuestVideoInput = {
  videoId?: unknown;
  originPhraseId?: unknown;
  originQuery?: unknown;
  restoreQuery?: unknown;
  restoreAnchorTime?: unknown;
  originCaption?: unknown;
  language?: unknown;
  accent?: unknown;
};
