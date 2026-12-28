import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DEV_ID, PRODUCT_ID, PRODUCT_NAME, makeProductPlugin, productInfoLua } from "../src/setup/plugin-id.js";

const repoInfo = readFileSync(fileURLToPath(new URL("../../plugin/LrC-AVG.lrplugin/Info.lua", import.meta.url)), "utf8");

describe("the setup's plugin ID", () => {
  it("turns the repo's dev Info.lua into the product's ID and name", () => {
    const out = productInfoLua(repoInfo);
    expect(out).toContain(`LrToolkitIdentifier = '${PRODUCT_ID}'`);
    expect(out).toContain(`LrPluginName = "${PRODUCT_NAME}"`);
    expect(out).not.toContain(DEV_ID);
  });

  it("refuses an Info.lua without the dev ID, so a missed swap fails the build", () => {
    expect(() => productInfoLua(productInfoLua(repoInfo))).toThrow(/exactly once/);
  });
});

describe("the staged plugin folder", () => {
  it("gets the product's ID in Info.lua and in the Metadata panel view (issue #403), and no dev ID stays in it", () => {
    const from = fileURLToPath(new URL("../../plugin/LrC-AVG.lrplugin/", import.meta.url));
    const dir = mkdtempSync(path.join(os.tmpdir(), "avg-plugin-id-"));
    try {
      cpSync(from, dir, { recursive: true });
      makeProductPlugin(dir);
      const lua = readdirSync(dir).filter((f) => f.endsWith(".lua"));
      expect(lua.filter((f) => readFileSync(path.join(dir, f), "utf8").replace(/--.*/g, "").includes(DEV_ID))).toEqual([]);
      expect(readFileSync(path.join(dir, "MetadataPanel.lua"), "utf8")).toContain(`"${PRODUCT_ID}.*"`);
      expect(() => makeProductPlugin(dir)).toThrow(/exactly once/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
