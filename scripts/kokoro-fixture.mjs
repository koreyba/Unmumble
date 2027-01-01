import assert from "node:assert/strict";
import { createReadStream, statSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { kokoroPath } from "../lib/kokoro/assets.ts";

// Resolve every file from the manifest or this build before accepting requests.
export function createKokoroFixture({ directory, files, web }) {
  const routes = new Map();
  const requests = [];
  function register(path, file, size) {
    assert.equal(statSync(file).size, size, "Unexpected size for " + path);
    const type = path.endsWith(".js") ? "text/javascript" : "application/octet-stream";
    routes.set(path, response => {
      requests.push(path);
      response.writeHead(200, { "Content-Type": type, "Content-Length": size });
      const stream = createReadStream(file);
      stream.on("error", () => response.destroy());
      response.on("close", () => stream.destroy());
      stream.pipe(response);
    });
  }

  for (const { name, size } of files) register(kokoroPath + name, join(directory, name), size);
  if (web) {
    routes.set("/", response => {
      response.setHeader("Content-Type", "text/html");
      response.end("<!doctype html><title>Kokoro smoke</title>");
    });
    for (const { fileName, source, code } of web.output) {
      if (fileName.endsWith(".js") || fileName.endsWith(".wasm")) {
        register("/" + fileName, join(web.directory, fileName), Buffer.byteLength(source ?? code));
      }
    }
  }

  const server = createServer((request, response) => {
    const send = routes.get(request.url);
    if (send) send(response);
    else response.writeHead(404).end();
  });
  return { server, requests };
}
