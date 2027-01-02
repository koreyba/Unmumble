#!/usr/bin/env node
import { readFileSync } from "node:fs";

const args = process.argv.slice(2);
const config = JSON.parse(readFileSync(args[args.indexOf("--config") + 1], "utf8"));
const db = config.d1_databases.find(binding => binding.binding === "DB");
process.stdout.write(JSON.stringify({ args, db }) + "\n");
