import { isAccountOwner } from "./account-owner.ts";
import { languageCodes, type LearningLanguage } from "./learning-language.ts";

// English is always available to legacy clients. New registry entries start
// disabled until their server binding explicitly opts in.
export function studyAudience(env: Env, language: LearningLanguage) {
  if (language === "en") return "all";
  const flag: unknown = Reflect.get(env, "STUDY_" + language.toUpperCase());
  return flag === "all" || flag === "owner" ? flag : "off";
}

export function canStudy(env: Env, language: LearningLanguage, subject?: string) {
  const audience = studyAudience(env, language);
  return audience === "all" || (audience === "owner" && !!subject && isAccountOwner(env, subject));
}

export function availableStudies(env: Env, subject?: string) {
  return languageCodes.filter(code => canStudy(env, code, subject));
}

// Sign-in hints only affect a new account's initial native language. A
// visitor hasn't proved which account they will use yet.
export function publicStudy(env: Env, language?: LearningLanguage) {
  return language && canStudy(env, language) ? language : undefined;
}

export function studyUnavailable() {
  return Response.json({ code: "STUDY_UNAVAILABLE", error: "Learning language unavailable." },
    { status: 503, headers: { "Cache-Control": "no-store" } });
}
