// A fake api for the browser tests: answers POST /api/searches with a fixed
// result, but only for a request that carries the sign-in header the proxy
// forwards (401 otherwise, like the real api). A query containing "slow" waits
// 1.5 s; one containing "fail" gets 502. GET and POST /api/bookmarks keep a
// per-user list in memory (404 for a place the searches never returned).
// The first GET of the user "e2e-waking" gets 503, like a sleeping database.
// POST /api/bookmarks/refresh gives a saved place a newer date.
// Port: E2E_API_PORT (default 3918).
import { createServer } from "node:http";

const port = Number(process.env.E2E_API_PORT ?? "3918");

const place = (id, name) => ({
  id,
  name,
  source: "google",
  photoCredit: { author: "Ann Author", authorUrl: "https://example.com/ann", mapsUrl: null },
  type: "Ramen",
  neighbourhood: "Soho",
  priceTier: "££",
  updatedAt: "2026-01-05T12:00:00+00:00",
  overview: {
    rating: 4.5,
    reviewCount: 120,
    address: "1 Test Street",
    openStatus: "Open now",
    reviewQuotes: [],
  },
});

function json(response, status, body) {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}

const known = [place("ramen-one", "Ramen One"), place("ramen-two", "Ramen Two")];
// Saved places per signed-in user, newest first; they last as long as the server.
const saved = new Map();
let asleep = true;

function bookmarks(request, response) {
  const user = request.headers["x-ms-client-principal-id"];
  if (!user) return json(response, 401, { error: "sign-in required" });
  if (request.method === "GET" && user === "e2e-waking" && asleep) {
    asleep = false;
    return json(response, 503, { error: "bookmarks unavailable" });
  }
  if (request.method === "GET") return json(response, 200, { places: saved.get(user) ?? [] });
  let raw = "";
  request.on("data", (chunk) => (raw += chunk));
  request.on("end", () => {
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      return json(response, 422, { error: "invalid body" });
    }
    const found = known.find((p) => p.id === body.placeId);
    if (body.saved === true && !found) return json(response, 404, { error: "unknown place" });
    const rest = (saved.get(user) ?? []).filter((p) => p.id !== body.placeId);
    saved.set(user, body.saved === true ? [found, ...rest] : rest);
    json(response, 200, { placeId: body.placeId, saved: body.saved });
  });
}

function refresh(request, response) {
  const user = request.headers["x-ms-client-principal-id"];
  if (!user) return json(response, 401, { error: "sign-in required" });
  let raw = "";
  request.on("data", (chunk) => (raw += chunk));
  request.on("end", () => {
    const list = saved.get(user) ?? [];
    const found = list.find((p) => p.id === JSON.parse(raw).placeId);
    if (!found) return json(response, 404, { error: "not saved" });
    const fresh = { ...found, updatedAt: "2026-12-13T12:00:00+00:00" };
    saved.set(user, list.map((p) => (p === found ? fresh : p)));
    json(response, 200, { place: fresh });
  });
}

const server = createServer((request, response) => {
  if (request.method === "GET" && request.url === "/health") {
    return json(response, 200, { ok: true });
  }
  if (request.method === "POST" && request.url === "/api/bookmarks/refresh") {
    return refresh(request, response);
  }
  if (request.url === "/api/bookmarks" && ["GET", "POST"].includes(request.method ?? "")) {
    return bookmarks(request, response);
  }
  if (request.method !== "POST" || request.url !== "/api/searches") {
    return json(response, 404, { error: "not found" });
  }
  if (!request.headers["x-ms-client-principal-id"]) {
    return json(response, 401, { error: "sign-in required" });
  }
  let raw = "";
  request.on("data", (chunk) => (raw += chunk));
  request.on("end", () => {
    let query = "";
    try {
      query = String(JSON.parse(raw).query ?? "");
    } catch {
      return json(response, 422, { error: "invalid body" });
    }
    if (query.includes("fail")) return json(response, 502, { error: "search unavailable" });
    const answer = () =>
      json(response, 200, {
        id: "fake-search",
        query,
        places: known,
      });
    if (query.includes("slow")) setTimeout(answer, 1500);
    else answer();
  });
});

server.listen(port, "127.0.0.1");
process.on("SIGTERM", () => server.close(() => process.exit(0)));
process.on("SIGINT", () => server.close(() => process.exit(0)));
