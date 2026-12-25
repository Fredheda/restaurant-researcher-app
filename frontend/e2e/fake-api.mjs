// A fake api for the browser tests: answers POST /api/searches with a fixed
// result ("demo" in the query: the fully researched places of app/fixtures), but
// only for a request that carries the sign-in header the proxy forwards (401
// otherwise, like the real api). A query containing "slow" waits
// 1.5 s; one containing "fail" gets 502. GET and POST /api/bookmarks keep a
// per-user list in memory (404 for a place the searches never returned).
// The first GET of the user "e2e-waking" gets 503, like a sleeping database.
// POST /api/bookmarks/refresh gives a saved or rated place a newer date.
// /api/visits follows the real api: every key required, the visit answered as
// stored, 404 for the edit of a visit that is gone.
// Port: E2E_API_PORT (default 3918).
import { createServer } from "node:http";
import { PLACES } from "../app/fixtures/places.ts";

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
// Visits per signed-in user, in the order they were created.
const visits = new Map();
let asleep = true;

function withBody(request, response, answer) {
  let raw = "";
  request.on("data", (chunk) => (raw += chunk));
  request.on("end", () => {
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      return json(response, 422, { error: "invalid body" });
    }
    answer(body);
  });
}

function bookmarks(request, response) {
  const user = request.headers["x-ms-client-principal-id"];
  if (!user) return json(response, 401, { error: "sign-in required" });
  if (request.method === "GET" && user === "e2e-waking" && asleep) {
    asleep = false;
    return json(response, 503, { error: "bookmarks unavailable" });
  }
  if (request.method === "GET") return json(response, 200, { places: saved.get(user) ?? [] });
  withBody(request, response, (body) => {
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
  withBody(request, response, ({ placeId }) => {
    const list = saved.get(user) ?? [];
    const rated = (visits.get(user) ?? []).some((v) => v.placeId === placeId);
    const found =
      list.find((p) => p.id === placeId) ?? (rated && known.find((p) => p.id === placeId));
    if (!found) return json(response, 404, { error: "not saved" });
    const fresh = { ...found, updatedAt: "2026-12-13T12:00:00+00:00" };
    saved.set(user, list.map((p) => (p === found ? fresh : p)));
    json(response, 200, { place: fresh });
  });
}

const VISIT_KEYS = [
  "id", "placeId", "visitedOn", "restaurant", "vibe", "staff", "service", "note", "items",
];

function newestFirst(user) {
  return [...(visits.get(user) ?? [])]
    .reverse()
    .sort((a, b) => b.visitedOn.localeCompare(a.visitedOn));
}

function saveVisit(user, { isNew, visit }, response) {
  const missing = VISIT_KEYS.find((key) => visit?.[key] === undefined);
  if (missing) return json(response, 422, { error: `invalid ${missing}` });
  const list = visits.get(user) ?? [];
  const id = visit.id.toLowerCase();
  const old = list.find((v) => v.id === id);
  if (!isNew && !old) return json(response, 404, { error: "not found" });
  if (old && old.placeId !== visit.placeId) return json(response, 422, { error: "invalid placeId" });
  if (!known.some((p) => p.id === visit.placeId)) {
    return json(response, 404, { error: "unknown place" });
  }
  const stored = {
    ...visit,
    id,
    note: visit.note?.trim() || null,
    items: visit.items
      .map((item) => ({ ...item, name: item.name.trim() }))
      .filter((item) => item.name || item.stars !== null),
  };
  visits.set(user, old ? list.map((v) => (v === old ? stored : v)) : [...list, stored]);
  if (isNew) {
    saved.set(user, (saved.get(user) ?? []).filter((p) => p.id !== visit.placeId));
  }
  json(response, 200, { visit: stored });
}

function visitRoutes(request, response) {
  const user = request.headers["x-ms-client-principal-id"];
  if (!user) return json(response, 401, { error: "sign-in required" });
  const route = `${request.method} ${request.url}`;
  if (route === "GET /api/visits") return json(response, 200, { visits: newestFirst(user) });
  if (route === "GET /api/visits/places") {
    const ids = [...new Set(newestFirst(user).map((v) => v.placeId))];
    return json(response, 200, { places: ids.map((id) => known.find((p) => p.id === id)) });
  }
  if (route === "POST /api/visits") {
    return withBody(request, response, (body) => saveVisit(user, body, response));
  }
  if (route === "POST /api/visits/delete") {
    return withBody(request, response, ({ id }) => {
      visits.set(user, (visits.get(user) ?? []).filter((v) => v.id !== id));
      json(response, 200, { id });
    });
  }
  return json(response, 404, { error: "not found" });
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
  if (request.url?.startsWith("/api/visits")) return visitRoutes(request, response);
  const readsSearch = request.method === "GET" && request.url === "/api/searches/fake-search";
  if (!readsSearch && (request.method !== "POST" || request.url !== "/api/searches")) {
    return json(response, 404, { error: "not found" });
  }
  if (!request.headers["x-ms-client-principal-id"]) {
    return json(response, 401, { error: "sign-in required" });
  }
  if (readsSearch) return json(response, 200, { id: "fake-search", query: "best", places: known });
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
        places: query.includes("demo") ? PLACES : known,
      });
    if (query.includes("slow")) setTimeout(answer, 1500);
    else answer();
  });
});

server.listen(port, "127.0.0.1");
process.on("SIGTERM", () => server.close(() => process.exit(0)));
process.on("SIGINT", () => server.close(() => process.exit(0)));
