import type { Page } from "@playwright/test";
import { findCard } from "../../../lib/vocabulary/card-match";
import { catalogFixture } from "./catalog";
import { makeReviewBoard } from "./review";

type Card = {
  id: string;
  text: string;
  status: string;
  context?: string;
  translation?: string;
  createdAt?: string;
  updatedAt?: string;
};
type CatalogCard = Pick<Card, "id" | "text"> & { analysis: { pattern: string; ipa: string } };
type Video = { id: string; videoId: string };
type Clip = { id: string; phraseId: string };

export async function stubPracticeSession(page: Page, user: { id: string }) {
  await page.route("**/api/session", route => route.fulfill({ json: { studyLanguages: ["en", "de"], user } }));
  await page.route("**/api/practice-memory**", route => route.fulfill({
    json: makeReviewBoard({ dueToday: [], problematic: [], upcoming: [] }),
  }));
}

/** A signed-in workspace that survives navigation between the catalog, trainer and lists. */
export async function stubAccount(page: Page, seed: {
  phrases?: Card[];
  catalog?: CatalogCard[];
  videos?: Video[];
  examples?: Clip[];
} = {}) {
  const user = { id: "learner", name: "Learner", email: "learner@example.com" };
  const videos = seed.videos ?? [];
  const examples = seed.examples ?? [];
  const phrases = [
    ...(seed.catalog ?? catalogFixture).map(card => ({
      ...card, pattern: card.analysis.pattern, ipa: card.analysis.ipa, sourceType: "catalog",
      source_type: "preset", status: "pick", translation: "", context: "",
    })),
    ...(seed.phrases ?? []).map(card => ({
      context: "", translation: "", ...card, pattern: card.text, ipa: "", sourceType: "custom",
      source_type: "custom", analysis: null, created_at: card.createdAt, updated_at: card.updatedAt,
    })),
  ];

  function addPhrase(data: Pick<Card, "text" | "translation" | "context">, now: string) {
    const matches = phrases.filter(p => p.text.toLowerCase() === data.text.toLowerCase());
    const saved = findCard(matches, data.translation ?? "") ?? matches.find(p => !p.translation);
    if (saved) {
      const created = saved.status === "pick";
      if (created) Object.assign(saved, { status: "to_learn", updated_at: now, created_at: now });
      saved.translation ||= data.translation || "";
      return { ...saved, created };
    }
    const card = {
      translation: "", context: "", ...data, id: crypto.randomUUID(), status: "to_learn",
      sourceType: "custom", source_type: "custom", analysis: null, pattern: data.text, ipa: "", created_at: now, updated_at: now,
    };
    phrases.push(card);
    return { ...card, created: true };
  }

  function removePhrase(id: string) {
    const index = phrases.findIndex(p => p.id === id);
    if (phrases[index]?.source_type === "preset") {
      phrases[index].status = "pick";
      return;
    }
    if (index >= 0) phrases.splice(index, 1);
    for (const clip of examples.filter(e => e.phraseId === id)) examples.splice(examples.indexOf(clip), 1);
  }

  await stubPracticeSession(page, user);
  await page.route("**/api/phrases*", route => {
    const req = route.request();
    const id = new URL(req.url()).searchParams.get("id");
    const now = new Date().toISOString();
    if (req.method() === "GET") return route.fulfill({ json: { user, phrases, examples: examples.filter(e => e.phraseId === id) } });
    if (req.method() === "DELETE") {
      if (id) removePhrase(id);
      return route.fulfill({ json: {} });
    }
    const data = req.postDataJSON();
    if (req.method() === "POST") return route.fulfill({ json: addPhrase(data, now) });
    for (const change of data.reorders ?? [data]) {
      const card = phrases.find(p => p.id === change.id);
      if (!card) return route.fulfill({ status: 404, json: {} });
      if (change.text && change.text !== card.text) {
        Object.assign(card, { sourceType: "custom", source_type: "custom", pattern: change.text, analysis: null, ipa: "" });
      }
      if (req.method() === "PUT") Object.assign(card, change);
      else Object.assign(card, { updated_at: now, ...change });
    }
    return route.fulfill({ json: { updated_at: now, ...data } });
  });
  await page.route("**/api/videos*", route => {
    const req = route.request();
    if (req.method() === "GET") return route.fulfill({ json: { videos } });
    if (req.method() === "DELETE") {
      const id = new URL(req.url()).searchParams.get("id");
      const index = videos.findIndex(video => video.id === id);
      if (index >= 0) videos.splice(index, 1);
      return route.fulfill({ json: {} });
    }
    const video = { ...req.postDataJSON(), id: crypto.randomUUID(), updatedAt: new Date().toISOString() };
    videos.unshift(video);
    return route.fulfill({ json: { video } });
  });
  await page.route("**/api/examples*", route => {
    const req = route.request();
    if (req.method() === "GET") return route.fulfill({ json: { examples } });
    const data = req.postDataJSON();
    const example = { ...data, id: crypto.randomUUID(), phrase_id: data.phraseId, external_id: data.externalId };
    examples.push(example);
    return route.fulfill({ json: { example } });
  });
  return { phrases, examples, videos };
}
