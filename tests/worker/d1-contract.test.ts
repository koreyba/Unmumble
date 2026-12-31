import { env } from "cloudflare:workers";
import { it } from "vitest";
import { d1Contract } from "../helpers/d1-contract";

for (const [name, check] of Object.entries(d1Contract)) {
  it(name, () => check(env.DB));
}
