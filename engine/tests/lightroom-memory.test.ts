import { expect, it } from "vitest";
import { megabytes } from "../src/devtools/lightroom-memory.js";

it("reads Lightroom's private memory from PowerShell's answer, and nothing when it is not running", () => {
  expect(megabytes("12777947136\r\n")).toBe(12186);
  expect(megabytes("")).toBeNull();
  expect(megabytes("Get-Process : Cannot find a process with the name \"Lightroom\".")).toBeNull();
});
