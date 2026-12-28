import { expect, it } from "vitest";
import { megabytes } from "../src/devtools/lightroom-memory.js";

it("reads Lightroom's memory whatever way Windows groups the number", () => {
  expect(megabytes('"Lightroom.exe","4242","Console","1","2,097,152 K"\r\n')).toBe(2048);
  expect(megabytes('"Lightroom.exe","4242","Console","1","2.097.152 K"')).toBe(2048);
  expect(megabytes("INFO: No tasks are running which match the specified criteria.")).toBeNull();
});
