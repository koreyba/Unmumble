import { expect } from "@playwright/test";
import { test } from "./fixture";
import { loseReply } from "./lost-reply";

test("the anniversary reveal retries a lost acknowledgment and stays acknowledged after reload", async ({ app, page }) => {
  const { user } = await (await page.request.get("/api/session")).json();
  await app.db.prepare("UPDATE users SET created_at='2022-01-15T10:00:00.000Z' WHERE id=?").bind(user.id).run();
  const endpoint = app.origin + "/api/progress/badges";
  const acknowledgments: { grantId: string; leaseId: string }[] = [];
  page.on("request", request => {
    if (request.url() !== endpoint) return;
    const body = request.postDataJSON();
    if (body.action === "ack") acknowledgments.push(body);
  });
  const { dropped } = await loseReply(page, endpoint, body => JSON.parse(body).action === "ack");
  const success = page.waitForResponse(response => response.url() === endpoint
    && response.request().postDataJSON().action === "ack" && acknowledgments.length === 2);

  await page.goto("/progress");
  await expect(page.locator(".special-awards")).toContainText("Happy Anniversary");
  expect(await dropped).toBe(200);
  expect((await success).status()).toBe(200);
  expect(acknowledgments).toHaveLength(2);
  expect(acknowledgments[1]).toEqual(acknowledgments[0]);

  const claim = page.waitForResponse(response => response.url() === endpoint
    && response.request().postDataJSON().action === "claim");
  await page.reload();
  const collection = await (await claim).json();
  expect(collection).toMatchObject({
    pending: [],
    grants: [{ badgeId: "happyAnniversary", grantId: acknowledgments[0].grantId, source: "automatic" }],
  });

  await expect(page.getByRole("button", { name: "Happy Anniversary · Earned" })).toHaveCount(1);
  await expect(page.locator(".special-awards")).toHaveCount(0);
  expect(acknowledgments).toHaveLength(2);
});
