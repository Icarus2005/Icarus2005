import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { test } from "node:test";
import { chromium } from "playwright";

test("private loopback form stages the client and requires only the masked one-time code", async () => {
  const child = spawn(process.execPath, ["scripts/clara-zoho-authorisation.mjs"], { stdio: ["ignore", "pipe", "ignore"] });
  try {
    await Promise.race([
      once(child.stdout, "data"),
      once(child, "exit").then(() => { throw new Error("Private prompt did not start"); }),
    ]);
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.goto("http://127.0.0.1:59572/");
      const id = page.getByLabel("Existing client ID");
      const secret = page.getByLabel("Existing client secret");
      assert.equal(await id.getAttribute("type"), "password");
      assert.equal(await secret.getAttribute("type"), "password");
      await id.fill("syntheticclient00001");
      await secret.fill("syntheticsecret00001");

      const rejected = await page.request.post("http://127.0.0.1:59572/client", {
        headers: { origin: "https://example.invalid" },
        form: { id: "syntheticclient00001", secret: "syntheticsecret00001", state: "synthetic" },
      });
      assert.equal(rejected.status(), 403);

      await page.getByRole("button", { name: "Keep client for this session" }).click();
      await page.getByText("Existing client loaded.", { exact: false }).waitFor();
      assert.equal(await page.getByLabel("Fresh one-time Zoho code").getAttribute("type"), "password");
      assert.equal(await id.count(), 0);
      assert.equal(await secret.count(), 0);
      assert.doesNotMatch(await page.content(), /syntheticclient|syntheticsecret/);
    } finally {
      await browser.close();
    }
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      const finished = once(child, "exit");
      child.kill();
      await finished.catch(() => null);
    }
  }
});
