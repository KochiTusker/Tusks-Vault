// A stand-in model for exact mode: an HTTP server that answers the Ollama chat
// API. It records every request body byte for byte and replies with whatever
// the harness queued, so the whole answer path (prompt in, cleaned reply out)
// can be compared across commits without a real model's variation.
//
// Ollama is the stand-in because it is the one connection that takes a plain
// loopback base URL from settings; nothing about Vault changes for the test.

import http from "node:http";

export async function startFakeModel() {
  const requests = [];
  let nextReply = "";
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      if (req.url === "/api/tags") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ models: [{ name: "behaviour-model" }] }));
        return;
      }
      if (req.url === "/api/chat" && req.method === "POST") {
        requests.push(body);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ model: "behaviour-model", message: { role: "assistant", content: nextReply }, done: true }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    reply(text) {
      nextReply = text;
    },
    /** Request bodies received since the last call. */
    take() {
      return requests.splice(0, requests.length);
    },
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}
