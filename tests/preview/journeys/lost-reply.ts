import type { Page } from "@playwright/test";

// Chromium drains the real response before dropping the connection to the UI.
// No synthetic response, bypassed write, or delay dependent on machine speed.
export async function loseReply(page: Page, url: string, match: (body: string) => boolean = () => true) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Fetch.enable", { patterns: [{ urlPattern: url, requestStage: "Response" }] });
  const dropped = new Promise<number>((resolve, reject) => {
    let armed = true;
    cdp.on("Fetch.requestPaused", async ({ requestId, request, responseStatusCode }) => {
      try {
        if (!armed || request.method !== "POST" || !match(request.postData ?? "")) {
          await cdp.send("Fetch.continueRequest", { requestId });
          return;
        }
        armed = false;
        await cdp.send("Fetch.getResponseBody", { requestId });
        await cdp.send("Fetch.failRequest", { requestId, errorReason: "ConnectionReset" });
        await cdp.detach();
        resolve(responseStatusCode ?? 0);
      } catch (error) {
        reject(error);
      }
    });
  });
  return { dropped };
}
