// @vitest-environment node
import { describe, expect, it } from "vitest";
import { principalHeaders } from "./principal";

function incoming(init: Record<string, string>): Headers {
  return new Headers(init);
}

describe("principalHeaders", () => {
  it("drops a name or provider that is malformed instead of refusing the request", () => {
    const out = principalHeaders(
      incoming({
        "x-ms-client-principal-id": "oid-1",
        "x-ms-client-principal-name": "José é",
        "x-ms-client-principal-idp": "not valid!",
      })
    );
    expect(Object.fromEntries(out!)).toEqual({ "x-ms-client-principal-id": "oid-1" });
  });

  it("drops a name that is too long", () => {
    const out = principalHeaders(
      incoming({ "x-ms-client-principal-id": "oid-1", "x-ms-client-principal-name": "n".repeat(301) })
    );
    expect(out!.has("x-ms-client-principal-name")).toBe(false);
  });
});
