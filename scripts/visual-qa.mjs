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
    viewport: { width: 1600, height: 1000 },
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

  let engineStarted = false;
  try {
    await page.evaluate(() => {
      document.querySelector<HTMLButtonElement>('[data-open="systems"]')?.click();
      document.querySelector<HTMLButtonElement>("#engine-start")?.click();
      const slider = document.querySelector<HTMLInputElement>("#thrust-slider");
      if (slider) {
        slider.value = "82";
        slider.dispatchEvent(new Event("input", { bubbles: true }));
      }
    });
    await page.waitForTimeout(5500);
    engineStarted = true;
  } catch (error) {
    console.log("Visual QA: engine control attempt did not complete:", String(error));
  }

  // Capture a clean airframe render. These styles are injected only into this
  // QA browser page; they do not modify the simulator's runtime UI or source.
  await page.addStyleTag({ content: `
    .topbar, .hud-left, .hud-right, .quickbar, .drawer, .atc-panel,
    .flight-controls, .bottom-status, .vignette, .toast,
    #loading, #paused-overlay, #crash-overlay { display: none !important; }
    html, body, #app { background: #9aa5ac !important; }
  ` });

  const capture = async (name) => {
    console.log("Visual QA: capturing", name);
    await page.screenshot({
      path: `${outputDir}/${name}`,
      animations: "disabled",
      timeout: 20000
    });
  };

  await capture("01-chase.png");

  // External front-quarter view.
  await page.mouse.move(800, 450);
  await page.mouse.down();
  await page.mouse.move(190, 370, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(600);
  await capture("02-front-quarter.png");

  // Broadside profile view.
  await page.mouse.move(800, 450);
  await page.mouse.down();
  await page.mouse.move(1028, 450, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(600);
  await capture("03-side-profile.png");

  // Elevated wing and engine view.
  await page.mouse.move(800, 450);
  await page.mouse.down();
  await page.mouse.move(800, 365, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(600);
  await capture("04-elevated.png");

  const diagnostics = await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>("#sim-canvas");
    const gl = canvas?.getContext("webgl2") || canvas?.getContext("webgl");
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
      "01-chase.png",
      "02-front-quarter.png",
      "03-side-profile.png",
      "04-elevated.png"
    ]
  };
  console.log(JSON.stringify(result, null, 2));
  if (!diagnostics.webgl) throw new Error("WebGL context could not be created in headless Chromium.");
  if (pageErrors.length) throw new Error("Browser page errors: " + pageErrors.join(" | "));

} finally {
  if (browser) await browser.close();
  server.kill("SIGTERM");
}
