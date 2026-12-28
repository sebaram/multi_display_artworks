import { test, expect, type Page } from "@playwright/test";
import { login, mutate } from "./helpers";

async function setup(page: Page) {
  page.setDefaultTimeout(10000);
  await login(page);
  const unique = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const room = await mutate(page, "/api/v1/admin/rooms", "POST", {
    name: `YouTube ${unique}`,
    description: "Owned external-player acceptance",
  });
  const wall = await mutate(page, "/api/v1/admin/walls", "POST", {
    name: `YouTube wall ${unique}`,
    description: "Owned wall",
    room: room.id,
    position: "0 1.6 -3",
    rotation: "0 0 0",
    width: 6,
    height: 4,
    depth: 0.2,
  });
  const config = (
    await (await page.request.get("/wall-presets/builtin-0.json")).json()
  ).config;
  Object.assign(config.state, {
    paused: true,
    showVideo: true,
    videoLayers: [
      {
        id: "yt",
        youtube: { id: "M7lc1UVf-VE" },
        x: 50,
        y: 50,
        width: 40,
        enabled: true,
        screens: {},
      },
    ],
  });
  let revision = 0;
  return {
    room,
    wall,
    config,
    async apply() {
      const binding = await mutate(
        page,
        `/api/v1/walls/${wall.id}/design`,
        "PUT",
        { config, expected_revision: revision },
      );
      revision = binding.revision;
    },
    async remove() {
      await mutate(
        page,
        `/api/v1/walls/${wall.id}/design?expected_revision=${revision}`,
        "DELETE",
      );
      revision = 0;
    },
    async cleanup() {
      const csrf = await (
        await page.request.get("/api/v1/auth/csrf", { timeout: 10000 })
      ).json();
      const headers = {
        Origin: "http://127.0.0.1:5173",
        "X-CSRF-Token": csrf.csrf_token,
      };
      async function remove(path: string) {
        const response = await page.request.delete(path, {
          headers,
          timeout: 10000,
        });
        if (!response.ok() && response.status() !== 404)
          throw Error(`Cleanup ${response.status()} ${await response.text()}`);
      }
      const current = await (
        await page.request.get(`/api/v1/walls/${wall.id}/design`, {
          timeout: 10000,
        })
      ).json();
      if (current)
        await remove(
          `/api/v1/walls/${wall.id}/design?expected_revision=${current.revision}`,
        );
      await remove(`/api/v1/admin/walls/${wall.id}`);
      await remove(`/api/v1/admin/rooms/${room.id}`);
    },
  };
}
async function finishCleanup(
  state: Awaited<ReturnType<typeof setup>>,
  primaryError: unknown,
) {
  try {
    await state.cleanup();
  } catch (error) {
    if (!primaryError) throw error;
    await test.info().attach("cleanup-error", {
      body: String(error),
      contentType: "text/plain",
    });
  }
}

test("external YouTube API fixture follows real live apply/source replacement/remove/navigation", async ({
  page,
}) => {
  test.setTimeout(60000);
  await page.route("https://www.youtube.com/iframe_api", (route) =>
    route.fulfill({
      path: "tests/fixtures/youtube-api.js",
      contentType: "text/javascript",
    }),
  );
  const state = await setup(page);
  let primaryError: unknown;
  try {
    await state.apply();
    await page.goto(`/room?room_id=${state.room.id}`);
    await page.getByRole("button", { name: "▶ YouTube", exact: true }).click();
    await expect(page.locator(".youtube-panel iframe")).toHaveCount(1);
    const panel = page.locator(".youtube-panel");
    await panel.getByRole("button", { name: "공유 재생", exact: true }).click();
    await expect
      .poll(() =>
        page.evaluate(() =>
          (window as any).__youtubePlayers[0].getPlayerState(),
        ),
      )
      .toBe(1);
    await panel
      .getByRole("button", { name: "공유 일시정지", exact: true })
      .click();
    await expect
      .poll(() =>
        page.evaluate(() =>
          (window as any).__youtubePlayers[0].getPlayerState(),
        ),
      )
      .toBe(2);
    await panel.getByLabel("이동 시간 (초)", { exact: true }).fill("7");
    await panel
      .getByRole("button", { name: "공유 위치 이동", exact: true })
      .click();
    await expect
      .poll(() =>
        page.evaluate(() =>
          Math.abs((window as any).__youtubePlayers[0].getCurrentTime() - 7),
        ),
      )
      .toBeLessThan(0.6);
    state.config.state.videoLayers[0].youtube.id = "dQw4w9WgXcQ";
    await state.apply();
    await expect
      .poll(() =>
        page.evaluate(
          () => (window as any).__youtubePlayers.at(-1).options.videoId,
        ),
      )
      .toBe("dQw4w9WgXcQ");
    expect(
      await page.evaluate(() => (window as any).__youtubePlayers[0].destroyed),
    ).toBe(true);
    await state.remove();
    await expect(page.locator(".youtube-panel")).toHaveCount(0);
    expect(
      await page.evaluate(() =>
        (window as any).__youtubePlayers.every(
          (player: any) => player.destroyed,
        ),
      ),
    ).toBe(true);
    await state.apply();
    await page.getByRole("button", { name: "▶ YouTube", exact: true }).click();
    await expect(page.locator(".youtube-panel iframe")).toHaveCount(1);
    await page.getByRole("link", { name: "← 전시 목록" }).click();
    expect(
      await page.evaluate(() =>
        (window as any).__youtubePlayers.every(
          (player: any) => player.destroyed,
        ),
      ),
    ).toBe(true);
  } catch (error) {
    primaryError = error;
    throw error;
  } finally {
    await finishCleanup(state, primaryError);
  }
});
