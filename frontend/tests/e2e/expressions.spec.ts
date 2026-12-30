import { test, expect } from "@playwright/test";
import { login, mutate } from "./helpers";
test.use({ launchOptions: { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] } });

test("a visitor sends a preset, creates an expression with a recorded voice, and turns webcam recognition on and off", async ({ page, browser }) => {
  await login(page);
  const room = await mutate(page, "/api/v1/admin/rooms", "POST", { name: `Expressions ${Date.now()}`, description: "" });
  const guestContext = await browser.newContext(), guest = await guestContext.newPage();
  await guest.addInitScript(() => {
    const state = window as any, play = HTMLMediaElement.prototype.play;
    state.clips = 0;
    HTMLMediaElement.prototype.play = async function () { await play.call(this); if (this.src.startsWith("blob:")) state.clips++; };
  });
  await page.addInitScript(() => {
    const state = window as any, open = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices), send = Worker.prototype.postMessage;
    state.tracks = []; state.frames = 0;
    navigator.mediaDevices.getUserMedia = async (wanted) => { const stream = await open(wanted); state.tracks.push(...stream.getTracks()); return stream; };
    Worker.prototype.postMessage = function (this: Worker, message: any, ...rest: any[]) { if (message?.image instanceof ImageBitmap) state.frames++; return (send as any).call(this, message, ...rest); };
  });
  try {
    await page.goto(`/room?room_id=${room.id}`);
    await guest.goto(`/room?room_id=${room.id}`);
    await page.getByRole("button", { name: "방문자", exact: true }).click({ timeout: 20_000 });
    await page.getByRole("button", { name: "외형 설정", exact: true }).click();
    await page.getByLabel("아바타 프리셋", { exact: true }).selectOption("casual");
    await page.getByRole("button", { name: "적용", exact: true }).click();
    const seen = () => guest.locator(".remote-avatar").evaluate((el: any) => {
      const root = el.avatarInstance?.root, at = (name: string) => root.getObjectByName(name).getWorldPosition(new (window as any).AFRAME.THREE.Vector3()).y;
      return root && { emoji: !!el.parentElement.object3DMap.expression, smile: !!root.getObjectByName("Face-smile")?.visible, laugh: !!root.getObjectByName("Face-laugh")?.visible,
        rightHandUp: at("rightHand") > at("rightUpperArm"), leftHandUp: at("leftHand") > at("leftUpperArm") };
    });
    await expect.poll(seen).toMatchObject({ emoji: false, rightHandUp: false });

    await page.getByText("감정표현", { exact: true }).click();
    await page.getByRole("button", { name: "인사", exact: true }).click();
    await expect.poll(seen).toMatchObject({ emoji: true, smile: true, rightHandUp: true, leftHandUp: false });
    await expect.poll(seen).toMatchObject({ emoji: false, smile: false, rightHandUp: false });

    await page.locator("#voice-admin-btn").click();
    await page.getByText("감정표현", { exact: true }).click();
    await page.getByRole("button", { name: "만들기", exact: true }).click();
    const editor = page.getByRole("dialog", { name: "감정표현 만들기" });
    await editor.getByLabel("이름").fill("만세");
    await editor.getByRole("button", { name: "🎉" }).click();
    await editor.getByLabel("얼굴").selectOption("laugh");
    await editor.getByLabel("동작").selectOption("cheer");
    await editor.getByRole("button", { name: "녹음", exact: false }).click();
    await page.waitForTimeout(700);
    await editor.getByRole("button", { name: "녹음 끝내기" }).click();
    await expect(editor.getByRole("button", { name: "듣기" })).toBeVisible();
    await editor.getByRole("button", { name: "저장", exact: true }).click();
    await expect(editor).toHaveCount(0);
    await page.getByText("감정표현", { exact: true }).click();
    await guest.getByRole("button", { name: "소리 켜기" }).click();
    await page.getByRole("button", { name: /^만세(?! 편집)/ }).click();
    await expect.poll(seen).toMatchObject({ emoji: true, laugh: true, rightHandUp: true, leftHandUp: true });
    await expect.poll(() => guest.evaluate(() => (window as any).clips)).toBe(1);
    await expect(page.locator(".expression-status")).toHaveText("🎉 만세 보냄");

    await page.getByText("웹캠 표정", { exact: true }).click();
    await page.getByRole("button", { name: "웹캠 켜기" }).click();
    const card = page.getByRole("region", { name: "웹캠 표정" });
    await expect(card.getByText("표정을 지어 보세요")).toBeVisible({ timeout: 60_000 });
    // A second frame is only sent once the first one has been recognised.
    await expect.poll(() => page.evaluate(() => (window as any).frames)).toBeGreaterThan(2);
    await card.getByRole("button", { name: "끄기" }).click();
    await expect(card).toHaveCount(0);
    expect(await page.evaluate(() => (window as any).tracks.map((track: MediaStreamTrack) => `${track.kind} ${track.readyState}`))).toEqual(["audio ended", "video ended"]);
  } finally {
    await guestContext.close();
    await mutate(page, `/api/v1/admin/rooms/${room.id}`, "DELETE");
  }
});
