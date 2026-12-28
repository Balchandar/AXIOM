// Exports docs/assets/axiom-explainer.html to a GIF. Needs ffmpeg on the PATH and the Inter font installed.
// Usage: node tooling/docs/render-explainer.ts [output.gif]
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const SECONDS = 10;
const FPS = 25; // GIF delays are whole hundredths of a second; 25 fps is exactly 4.
const COLORS = 128;

const source = new URL("../../docs/assets/axiom-explainer.html", import.meta.url);
const output = process.argv[2] ?? fileURLToPath(new URL("../../docs/assets/axiom-explainer.gif", import.meta.url));
const frames = mkdtempSync(join(tmpdir(), "axiom-explainer-"));

try {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1200, height: 675 } });
  await page.goto(source.href);
  await page.evaluate("window.paused = true; document.fonts.ready.then(() => {})");
  if (!(await page.evaluate("document.fonts.check('40px Inter')"))) throw new Error("The Inter font is not installed.");
  for (let i = 0; i < SECONDS * FPS; i++) {
    await page.evaluate(`render(${i / FPS})`);
    await page.screenshot({ path: join(frames, `${String(i).padStart(4, "0")}.png`) });
  }
  await browser.close();

  const filter = `split[a][b];[a]palettegen=max_colors=${COLORS}:stats_mode=full:reserve_transparent=1[p];[b][p]paletteuse=dither=none`;
  execFileSync("ffmpeg", ["-y", "-v", "error", "-framerate", String(FPS), "-i", join(frames, "%04d.png"), "-filter_complex", filter, "-loop", "0", output]);
  process.stdout.write(`${output}: ${SECONDS * FPS} frames, ${Math.round(statSync(output).size / 1024)} KB\n`);
} finally {
  rmSync(frames, { recursive: true, force: true });
}
