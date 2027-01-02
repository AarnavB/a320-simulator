import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";

const baseUrl = "http://127.0.0.1:4173/?visual-qa=1";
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
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1
  });
  const pageErrors = [];
  const consoleErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  page.on("console", message => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });

  page.setDefaultTimeout(10000);
  console.log("Visual QA: opening built simulator");
  await page.goto(baseUrl, { waitUntil: "domcontentloaded", timeout: 45000 });
  await page.locator("#sim-canvas").waitFor({ state: "attached", timeout: 15000 });
  await page.waitForTimeout(4000);
  console.log("Visual QA: page loaded; testing engine controls");

  // Start the engines with bounded UI actions. A failed engine start must
  // not block static aircraft capture.
  let engineStarted = false;
  try {
    await page.locator('[data-open="systems"]').first().click({ timeout: 4000 });
    await page.locator("#engine-start").waitFor({ state: "visible", timeout: 4000 });
    await page.locator("#engine-start").click({ timeout: 4000 });
    await page.locator("#thrust-slider").evaluate(element => {
      const slider = element;
      slider.value = "82";
      slider.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.waitForFunction(() => {
      const n1 = Number.parseFloat(document.querySelector("#hud-n1")?.textContent ?? "0");
      const n2 = Number.parseFloat(document.querySelector("#hud-n2")?.textContent ?? "0");
      return n1 > 25 && n2 > 65;
    }, null, { timeout: 7000 });
    engineStarted = true;
  } catch (error) {
    console.log("Visual QA: engine-on check unavailable; retaining static captures:", String(error));
  }

  await page.addStyleTag({ content: `
    .topbar, .hud-left, .hud-right, .quickbar, .drawer, .atc-panel,
    .flight-controls, .bottom-status, .vignette, .toast,
    #loading, #paused-overlay, #crash-overlay { display: none !important; }
    html, body, #app { background: #9aa5ac !important; }
  ` });

  const canvas = page.locator("#sim-canvas");
  const capture = async (name) => {
    console.log("Visual QA: capturing", name);
    await canvas.screenshot({
      path: `${outputDir}/${name}`,
      timeout: 12000
    });
  };

  // Front-quarter, broadside and elevated views of the aircraft canvas only.
  await capture("01-front-quarter.png");

  await page.mouse.move(640, 400);
  await page.mouse.down();
  await page.mouse.move(845, 400, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(250);
  await capture("02-side-profile.png");

  await page.mouse.move(640, 400);
  await page.mouse.down();
  await page.mouse.move(640, 330, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(250);
  await capture("03-elevated.png");

  const diagnostics = await page.evaluate(() => {
    const canvas = document.querySelector("#sim-canvas");
    const gl = canvas instanceof HTMLCanvasElement
      ? (canvas.getContext("webgl2") || canvas.getContext("webgl"))
      : null;
    return {
      canvasWidth: canvas?.width ?? 0,
      canvasHeight: canvas?.height ?? 0,
      webgl: Boolean(gl),
      engineStatus: document.querySelector("#hud-engines")?.textContent ?? "hidden"
    };
  });
  const result = {
    ...diagnostics,
    engineStartAttempted: engineStarted,
    pageErrors,
    consoleErrors: consoleErrors.slice(0, 25),
    screenshots: [
      "01-front-quarter.png",
      "02-side-profile.png",
      "03-elevated.png"
    ]
  };
  console.log(JSON.stringify(result, null, 2));
  if (!diagnostics.webgl) throw new Error("WebGL context could not be created in headless Chromium.");
  if (pageErrors.length) throw new Error("Browser page errors: " + pageErrors.join(" | "));

} finally {
  if (browser) await browser.close();
  server.kill("SIGTERM");
}
