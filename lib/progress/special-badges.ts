// Stable identifiers are also the locale suffixes and the keys in the award journal.
const contribution = { automatic: false, counted: false, secret: false } as const;
const repeated = { ...contribution, counted: true } as const;
const practice = { ...contribution, automatic: true } as const;
const surprise = { ...practice, secret: true } as const;

export const specialBadges = {
  betaTester: contribution,
  earlyAdopter: contribution,
  bugHunter: repeated,
  coCreator: repeated,
  supporter: contribution,
  ambassador: contribution,
  unstoppable: practice,
  centurion: practice,
  happyAnniversary: surprise,
  explorer: surprise,
} as const;

export const SPECIAL_BADGE_LEASE_MS = 60_000;
export type SpecialBadgeId = keyof typeof specialBadges;
export const specialBadgeIds = Object.keys(specialBadges) as SpecialBadgeId[];

export function isSpecialBadgeId(id: unknown): id is SpecialBadgeId {
  return typeof id === "string" && Object.hasOwn(specialBadges, id);
}

export type SpecialGrant = {
  grantId: string;
  badgeId: SpecialBadgeId;
  awardedAt: string;
  source: "owner" | "automatic";
};

export type BadgeAward = SpecialGrant & { count: number };
export type SpecialCollection = {
  grants: SpecialGrant[];
  pending: BadgeAward[];
  leaseId?: string;
};
