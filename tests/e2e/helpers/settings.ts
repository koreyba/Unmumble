import type { Page } from "@playwright/test";

export const learner = { id: "learner", email: "learner@example.com" };
export const languages = [{ code: "de", name: "German" }, { code: "uk", name: "Ukrainian" }];
export const shared = { provider: "deepl", label: "DeepL", configured: true, source: "default" };

export async function signedIn(page: Page) {
  await page.route("**/api/session", route => route.fulfill({ json: { studyLanguages: ["en", "de"], user: learner } }));
  await page.route("**/api/integrations", route => route.fulfill({ json: { integrations: [shared] } }));
  await page.route("**/api/settings/native-language", route => route.fulfill({
    json: { nativeLanguage: "uk", languages },
  }));
  await page.route("**/api/settings/voice", route => route.fulfill({ json: { accountId: learner.id, preference: null } }));
  await page.route("**/api/settings/name", route => route.fulfill({ json: { accountId: learner.id, name: "Anna" } }));
}
