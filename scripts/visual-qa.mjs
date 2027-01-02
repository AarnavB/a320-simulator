import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";

const baseUrl = "http://127.0.0.1:4173";
const outputDir = "artifacts/visual-qa";
await mkdir(outputDir, { recursive: true });

const server = spawn("npm", ["run", "preview", "--", "--host", "127.0.0.1", "--port", "4173", "--strictPort"], {
  stdio: ["ignore", "pipe", "pipe"]
});
let serverOutput = "";
server.stdout.on("data", chunk => { serverOutput += chunk.toString(); });
server.stderr.on("data", chunk => { serverOutput += chunk.toString(); });

async function waitForServer() {
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      const response = await fetch(baseUrl);
      if (response.ok) return;
    } catch {
      // Vite preview is still starting.
    }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw new Error("Vite preview did not become ready.\n" + serverOutput);
}

let browser;
try {
  await waitForServer();
  browser = await chromium.launch({
    headless: true,
    args: [
      "--no-sandbox",
      "--disable-dev-shm-usage",
      "--enable-webgl",
      "--ignore-gpu-blocklist",
      "--use-gl=angle",
      "--use-angle=swiftshader"
    ]
  });

  const page = await browser.newPage({
    viewport: { width: 1600, height: 1000 },
    deviceScaleFactor: 1
  });
  const pageErrors = [];
  const consoleErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  page.on("console", message => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });

  await page.goto(baseUrl, { waitUntil: "domcontentloaded", timeout: 45000 });
  await page.locator("#sim-canvas").waitFor({ state: "visible", timeout: 30000 });
  await page.waitForTimeout(8000);

  const loadingStillVisible = await page.locator("#loading").count();
  if (loadingStillVisible) {
    await page.waitForFunction(() => !document.querySelector("#loading"), { timeout: 10000 });
  }

  // Open the Systems drawer before using its engine-start control.
  await page.locator('[data-open="systems"]').first().click();
  await page.locator("#engine-start").waitFor({ state: "visible", timeout: 5000 });

  // Start the engines, set high thrust with the parking brake still applied,
  // and allow the N1 visual spool to reach a clearly inspectable speed.
  await page.locator("#engine-start").click();
  await page.locator("#thrust-slider").evaluate(element => {
    element.value = "82";
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await page.waitForTimeout(9000);

  // Remove simulator UI only in the QA capture; the actual app UI is untouched.
  await page.addStyleTag({ content: `
    .topbar, .hud-left, .hud-right, .quickbar, .drawer, .atc-panel,
    .flight-controls, .bottom-status, .vignette, .toast,
    #loading, #paused-overlay, #crash-overlay { display: none !important; }
    html, body, #app { background: #9aa5ac !important; }
  ` });

  const canvas = page.locator("#sim-canvas");
  await canvas.screenshot({ path: `${outputDir}/01-chase-running.png` });

  // External front-quarter view.
  await page.mouse.move(800, 520);
  await page.mouse.down();
  await page.mouse.move(190, 440, { steps: 18 });
  await page.mouse.up();
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${outputDir}/02-front-quarter-running.png` });

  // Broadside profile view.
  await page.mouse.move(800, 520);
  await page.mouse.down();
  await page.mouse.move(1028, 520, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${outputDir}/03-side-profile-running.png` });

  // Elevated wing/engine view.
  await page.mouse.move(800, 520);
  await page.mouse.down();
  await page.mouse.move(800, 430, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${outputDir}/04-elevated-running.png` });

  const webgl = await canvas.evaluate(element => {
    const gl = element.getContext("webgl2") || element.getContext("webgl");
    return Boolean(gl);
  });
  const result = {
    webgl,
    pageErrors,
    consoleErrors: consoleErrors.slice(0, 25),
    screenshots: [
      "01-chase-running.png",
      "02-front-quarter-running.png",
      "03-side-profile-running.png",
      "04-elevated-running.png"
    ]
  };
  console.log(JSON.stringify(result, null, 2));
  if (!webgl) throw new Error("WebGL context could not be created in headless Chromium.");
  if (pageErrors.length) throw new Error("Browser page errors: " + pageErrors.join(" | "));
} finally {
  if (browser) await browser.close();
  server.kill("SIGTERM");
}
