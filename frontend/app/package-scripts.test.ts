import { expect, it } from "vitest";
import { scripts } from "../package.json";

it("dev and start listen on this machine only", () => {
  expect(scripts.dev).toContain("--hostname 127.0.0.1");
  expect(scripts.start).toContain("--hostname 127.0.0.1");
});
