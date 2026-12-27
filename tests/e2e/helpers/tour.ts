import { expect, type Page } from "@playwright/test";

export async function tourResults(page: Page, tour: "practice" | "trainer") {
  const results: string[] = [];
  await page.route(`**/api/settings/${tour}-tour`, route => {
    if (route.request().method() === "PUT") {
      const { accountId, status } = route.request().postDataJSON();
      expect(accountId).toBe("learner");
      results.push(status);
      return route.fulfill({ status: 204 });
    }
    return route.fulfill({ json: { accountId: "learner", status: results.at(-1) ?? "pending" } });
  });
  return results;
}
