// These headers opt an authenticated Review client into read-only recovery.
// The request ID correlates an acknowledgement. It is not a key for resending a write.
export const REVIEW_REQUEST_HEADER = "X-Practice-Request";
export const REVIEW_ACCOUNT_HEADER = "X-Practice-Account";

export function reviewAccountHeaders(accountId: string) {
  return { [REVIEW_ACCOUNT_HEADER]: encodeURIComponent(accountId) };
}
