import { readFileSync, readdirSync } from "node:fs";

const directory = new URL("../../drizzle/", import.meta.url);

export function migrationNames() {
  return readdirSync(directory).filter(name => name.endsWith(".sql")).sort();
}

export function applyMigrations(db, { after = -1, through = Infinity } = {}) {
  for (const name of migrationNames()) {
    const number = Number(name.slice(0, 4));
    if (number > after && number <= through) db.exec(readFileSync(new URL(name, directory), "utf8"));
  }
}
