import assert from "node:assert/strict";
import test from "node:test";

const userContext = await import("../lib/user-context.ts").catch(() => ({}));

test("identity codec round-trips a Unicode user context without exposing raw JSON", () => {
  assert.equal(typeof userContext.encodeUserContext, "function");
  assert.equal(typeof userContext.decodeUserContext, "function");

  const context = {
    subject: "google-subject-123",
    email: "user@example.com",
    name: "Алиса Иванова",
  };
  const encoded = userContext.encodeUserContext(context);

  assert.notEqual(encoded.includes("user@example.com"), true);
  assert.deepEqual(userContext.decodeUserContext(encoded), context);
});

test("user fields preserve the original trimming, lowercase and length limits", () => {
  const subject = "Ф".repeat(240);
  const email = "a".repeat(308) + "@example.org";
  const name = "Z".repeat(240);
  const input = { subject: "  " + subject + "x ", email: email.toUpperCase() + "y", name: name + "z" };
  assert.deepEqual(userContext.normalizeUserContext(input), { subject, email, name });
  assert.deepEqual(userContext.normalizeUserContext({ subject: "  Alice  ", email: "", name: null }), {
    subject: "Alice", email: "", name: "",
  });
  assert.equal(userContext.normalizeUserContext({ subject: "    " }), null);
  assert.equal(userContext.normalizeUserContext({ subject: "Alice", email: "Alice" }), null);
});

test("profile encoding is byte-compatible across Unicode and padding lengths", () => {
  for (const name of ["", "A", "AB", "你好", "Иван 😀"]) {
    const data = { subject: "abc", email: "a@example.org", name };
    const known = Buffer.from(JSON.stringify(data), "utf8").toString("base64url");
    assert.equal(userContext.encodeUserContext(data), known);
    assert.deepEqual(userContext.decodeUserContext(known), data);
  }
});
