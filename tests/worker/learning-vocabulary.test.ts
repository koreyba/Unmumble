/// <reference types="@cloudflare/vitest-plugin/types" />
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { GERMAN_CARDS } from "@/lib/catalog/german";
import { GET as catalog } from "@/app/api/catalog/route";
import { DELETE as removeExample, GET as examples, POST as addExample } from "@/app/api/examples/route";
import { DELETE, GET, PATCH, POST, PUT } from "@/app/api/phrases/route";
import { cardPageRows } from "@/lib/agent-tools/card-page-query";
import { withLearningLanguage } from "@/lib/learning-context";
import { AUTHENTICATED_USER_HEADER, encodeUserContext } from "@/lib/user-context";

const user = { subject: "bilingual", email: "bilingual@example.org", name: "Learner" };
function request(path: string, method = "GET", data?: object) {
  return new Request("https://local.test/api/" + path, {
    method,
    headers: { [AUTHENTICATED_USER_HEADER]: encodeUserContext(user) },
    body: data && JSON.stringify(data),
  });
}

it("isolates phrase IDs, saved examples, edits, exports and the catalog by course on D1", async () => {
  const db = env.DB;
  await applyD1Migrations(db, (env as Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);
  await db.prepare("INSERT INTO users (id, created_at, updated_at) VALUES (?,0,0)").bind(user.subject).run();
  const values = { text: "Gift", translation: "подарок" };
  const save = async () => (await POST(request("phrases", "POST", values))).json<{ id: string }>();
  const { id } = await save();
  const clip = { phraseId: id, provider: "tatoeba", externalId: "123", query: values.text };
  const example = await (await addExample(request("examples", "POST", clip))).json<{ id: string }>();
  const detail = async (query: string) => (await GET(request("phrases?" + query))).json<{
    phrases: { id: string }[]; examples: { id: string }[];
  }>();
  expect((await detail("text=gift")).examples[0].id).toBe(example.id);
  expect(await detail("id=")).toMatchObject({ phrases: [], examples: [] });
  await withLearningLanguage("de", async () => {
    const body = await (await catalog(request("catalog"))).json<{ cards: { id: string }[] }>();
    expect(body.cards.map(card => card.id)).toEqual(GERMAN_CARDS.map(card => card.id));
    expect(body.cards[0]).toMatchObject({
      text: "Guten Morgen", analysis: { kind: "lexicon", ipa: "", mechanisms: [] },
    });
    expect(body).toMatchObject({ mechanisms: {}, formats: { lexicon: expect.any(Object) } });
    expect(await detail("id=a01")).toMatchObject({ phrases: [] });
    expect(await detail("id=" + id)).toMatchObject({ phrases: [], examples: [] });
    expect((await detail("text=gift")).phrases).toEqual([]);
    expect((await examples(request("examples?phraseId=" + id))).status).toBe(404);
    expect((await addExample(request("examples", "POST", clip))).status).toBe(404);
    expect((await removeExample(request("examples?id=" + example.id, "DELETE"))).status).toBe(404);
    expect((await PUT(request("phrases", "PUT", { id, ...values, previous: values }))).status).toBe(404);
    expect((await PATCH(request("phrases", "PATCH", { id, status: "learnt" }))).status).toBe(404);
    expect((await DELETE(request("phrases?id=" + id, "DELETE"))).status).toBe(404);
    const german = await save();
    expect(german.id).not.toBe(id);
    const translation = "яд";
    expect((await PUT(request("phrases", "PUT", {
      id: german.id, text: values.text, translation, previous: values,
    }))).status).toBe(200);
    expect(await detail("text=gift")).toMatchObject({ phrases: [{ id: german.id, translation }], examples: [] });
    expect(await (await GET(request("phrases?export=words"))).json()).toMatchObject({
      words: [{ text: values.text, translation }],
    });
    const oil = async (text: string) =>
      (await POST(request("phrases", "POST", { text, translation: "масло" }))).json<{ id: string }>();
    const { id: oilId } = await oil("Öl");
    expect(oilId).toBeTruthy();
    expect((await oil("öl")).id).toBe(oilId);
    for (const [query, rank] of [["öl", 0], ["ö", 2]] as const) {
      const page = await cardPageRows(db, user.subject, { query, limit: 5 });
      expect(page.results).toMatchObject([{ text: "Öl", phraseId: oilId, rank }]);
    }
  });
  expect(await detail("id=de-001")).toMatchObject({ phrases: [] });
  expect(await detail("id=" + id)).toMatchObject({ phrases: [{ id, ...values }], examples: [{ id: example.id }] });
});
