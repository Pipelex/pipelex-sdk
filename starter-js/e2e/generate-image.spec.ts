import { test, expect } from "@playwright/test";
import { requireLiveApi } from "./liveApi";

// These tests hit the live Pipelex API configured by PIPELEX_BASE_URL +
// PIPELEX_API_KEY in `.env.local`, and cost an image-generation call. Image
// generation is slow, so the timeouts are generous. They skip cleanly when no
// key is set (see e2e/liveApi.ts).
requireLiveApi();

test("streams live status, then generates an image", async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto("/");
  await page.getByRole("tab", { name: /image generation/i }).click();

  // Image generation outlives the hosted ~30s synchronous limit; the run is
  // started and polled, so it returns the image however long it takes.
  await page
    .getByRole("textbox", { name: "Image prompt" })
    .fill("A simple red circle on a plain white background.");
  await page.getByRole("button", { name: /generate image/i }).click();

  // The run shows from the submit on: its timeline, or the status card on a
  // base URL that serves no progress. Image gen is slow enough that this is
  // reliably observable before the result.
  const running = page.getByRole("region", { name: "Run progress" });
  await expect(running.or(page.getByText(/… \d+\.\ds$/))).toBeVisible({ timeout: 30_000 });

  const result = page.getByRole("region", { name: "Generated image" });
  await expect(result).toBeVisible({ timeout: 150_000 });

  // `locator("img")` rather than `getByRole("img")`, deliberately. The result
  // is rendered by the form kernel's `StuffViewer`, whose own chrome sits
  // inside this region — and its Download button carries a lucide icon, an
  // inline `<svg>` that ARIA counts as role `img`. So the accessible query
  // matches two elements and fails on strict mode. The element selector is the
  // stable one here: kernel icons are always `<svg>`, a rendered file is always
  // an `<img>`. Its `alt` is no better a handle — the kernel fills it with the
  // payload's caption or filename and only falls back to "Preview".
  const image = result.locator("img");
  await expect(image).toBeVisible();
  await expect(image).toHaveAttribute("src", /\S/);
});
