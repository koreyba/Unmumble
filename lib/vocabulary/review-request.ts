// These headers opt an authenticated Review client into read-only recovery.
// The request ID correlates an acknowledgement. It is not a key for resending a write.
export const REVIEW_REQUEST_HEADER = "X-Practice-Request";
export const REVIEW_ACCOUNT_HEADER = "X-Practice-Account";

export const REVIEW_QUEUE_FORMAT = "queue-v1";
export const REVIEW_COUNT_FORMAT = "count-v1";
export type ReviewCount = { format: typeof REVIEW_COUNT_FORMAT; evaluatedAt: string; dueCount: number };
const boardHeader = "X-Practice-Board";
const boardParam = "practiceBoard";

export function reviewBoardHeaders(
  accountId: string, format: typeof REVIEW_QUEUE_FORMAT | typeof REVIEW_COUNT_FORMAT = REVIEW_QUEUE_FORMAT,
) {
  return { ...reviewAccountHeaders(accountId), [boardHeader]: format };
}

export function reviewResponseFormat(request: Request) {
  return request.headers.get(boardHeader) ?? new URL(request.url).searchParams.get(boardParam);
}

export function reviewAccountHeaders(accountId: string) {
  return { [REVIEW_ACCOUNT_HEADER]: encodeURIComponent(accountId) };
}

// The native bridge carries paths and bodies only. Bind each request to the
// expected account without putting a user ID or a stable identifier in the URL.
// This is a stale-session check. Only the server session authenticates the user.
const ownerParam = "practiceOwner";
const requestParam = "practiceRequest";

async function ownerMarker(encodedAccount: string, nonce: string) {
  const bytes = new TextEncoder().encode(nonce + ":" + encodedAccount);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return nonce + "." + Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function bindMobilePracticeRequest(url: URL, headers: Headers) {
  const account = headers.get(REVIEW_ACCOUNT_HEADER);
  if (account === null) return;
  url.searchParams.set(ownerParam, await ownerMarker(account, crypto.randomUUID()));
  const format = headers.get(boardHeader);
  if (format === REVIEW_QUEUE_FORMAT || format === REVIEW_COUNT_FORMAT) url.searchParams.set(boardParam, format);
  const requestId = headers.get(REVIEW_REQUEST_HEADER);
  if (requestId !== null) url.searchParams.set(requestParam, requestId);
}

export async function practiceRequest(request: Request, subject: string) {
  const params = new URL(request.url).searchParams;
  const account = request.headers.get(REVIEW_ACCOUNT_HEADER);
  const marker = params.get(ownerParam);
  const requestId = request.headers.get(REVIEW_REQUEST_HEADER) ?? params.get(requestParam);
  const encoded = encodeURIComponent(subject);
  if ((account !== null && account !== encoded)
      || (marker !== null && marker !== await ownerMarker(encoded, marker.split(".")[0]))
      || (account === null && marker === null && requestId !== null)) {
    return Response.json({ code: "review_account_changed", error: "Review account changed." }, {
      status: 409, headers: { "Cache-Control": "private, no-store" },
    });
  }
  return { requestId };
}
