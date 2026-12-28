// What the edit checks compare settings with (src/devtools/edit-check.ts): the plugin writes a table's keys in no fixed order.

import { expect, it } from "vitest";
import { differing } from "../src/devtools/edit-check.js";

it("takes a table with its keys in another order as the same, and names one that changed", () => {
  const was = { Exposure2012: 0.3, Look: { Name: "Adobe Color", Amount: 1, Parameters: { Version: "15.4", Table: [1, 2] } } };
  const same = { Look: { Parameters: { Table: [1, 2], Version: "15.4" }, Amount: 1, Name: "Adobe Color" }, Exposure2012: 0.3 };
  expect(differing(was, same)).toEqual([]);
  expect(differing(was, { ...same, Look: { ...same.Look, Amount: 0.5 } })).toEqual(["Look"]);
  expect(differing(was, { ...same, Look: { ...same.Look, Parameters: { Version: "15.4", Table: [2, 1] } } })).toEqual(["Look"]);
  expect(differing(was, { Exposure2012: 0.3 })).toEqual(["Look"]);
});
