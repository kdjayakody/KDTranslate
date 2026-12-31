import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const webRoot = path.resolve(fileURLToPath(new URL("../../web/", import.meta.url)));
const contentTypes = {
  ".gz": "application/gzip",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".wasm": "application/wasm",
};

let server;
let origin;

test.beforeAll(async () => {
  server = createServer(async (request, response) => {
    if (request.method !== "GET") {
      response.writeHead(405).end();
      return;
    }

    try {
      const pathname = decodeURIComponent(
        new URL(request.url ?? "/", "http://localhost").pathname,
      );
      const filePath = path.resolve(webRoot, pathname.slice(1) || "index.html");
      if (
        filePath !== webRoot &&
        !filePath.startsWith(`${webRoot}${path.sep}`)
      ) {
        response.writeHead(403).end();
        return;
      }

      const content = await readFile(filePath);
      response.writeHead(200, {
        "content-type":
          contentTypes[path.extname(filePath)] ?? "application/octet-stream",
      });
      response.end(content);
    } catch (error) {
      if (error.code === "ENOENT" || error.code === "EISDIR") {
        response.writeHead(404).end();
        return;
      }
      response.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
      response.end(error.message);
    }
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  origin = `http://127.0.0.1:${server.address().port}`;
});

test.afterAll(async () => {
  await new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
});

test("translates English to Sinhala and back with Swap", async ({ page }) => {
  await page.goto(origin);
  await expect(page.locator("#status")).toHaveText("Ready.");

  const output = page.locator("#output");
  await page.locator("#input").fill("Hello, how are you today?");
  await expect(output).toContainText(/[\u0D80-\u0DFF]/u);
  await expect(page.locator("#status")).toHaveText(/^Refined in \d+ ms\.$/);

  await page.getByRole("button", { name: "Swap languages" }).click();
  await expect(page.locator("#from-name")).toHaveText("සිංහල");
  await expect(page.locator("#to-name")).toHaveText("English");
  await expect(output).toContainText(/[A-Za-z]/);
  await expect(page.locator("#status")).toHaveText(/^Refined in \d+ ms\.$/);
});
