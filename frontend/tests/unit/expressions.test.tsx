import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import catalog from "../../public/avatars/catalog.fixture.json";
import { EXPRESSION_MS, classifySample, createSampleFilter, presetById } from "../../src/avatar/expressions";
import { updateAvatarMotion } from "../../src/avatar/motion";
import { jointWorldTransforms } from "../../src/avatar/pose";
import type { AvatarPreset } from "../../src/avatar/types";
import { createAvatarExpressions } from "../../src/scene/avatar-expression.js";
import { startWebcam } from "../../src/scene/webcam-expressions";
import { encodeWav } from "../../src/scene/voice-clip";
import { Expressions } from "../../src/features/room/Expressions";
import { loadCustom, saveCustom } from "../../src/features/room/custom-expressions";

const clips = vi.hoisted(() => ({ recordClip: vi.fn() }));
vi.mock("../../src/scene/voice-clip", async (original) => ({ ...await original<object>(), ...clips }));
vi.mock("../../src/features/avatar/AvatarPreview", () => ({ AvatarPreview: () => null }));

beforeEach(() => {
  const saved = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => saved.set(key, value) });
  HTMLDialogElement.prototype.showModal ??= function () { this.open = true; };
});
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.unstubAllGlobals(); });

test("webcam samples become presets; one odd sample is ignored and a held face repeats only after it ran out", () => {
  expect(classifySample({ mouthSmileLeft: 0.8, mouthSmileRight: 0.7 }, [])).toBe("smile");
  expect(classifySample({ mouthSmileLeft: 0.8, mouthSmileRight: 0.7 }, ["Open_Palm"])).toBe("wave");
  expect(classifySample({ mouthShrugLower: 0.6, browInnerUp: 0.6 }, [])).toBe("sad");
  expect(classifySample({ jawOpen: 0.6 }, [])).toBeNull();
  const filter = createSampleFilter();
  expect([filter("smile", 0), filter(null, 200), filter("smile", 400), filter("smile", 600), filter("smile", 800)])
    .toEqual([null, null, null, "smile", null]);
  expect(filter("smile", 601 + EXPRESSION_MS)).toBe("smile");
});

test("a voice clip is the 16 kHz mono WAV the server accepts, cut at three seconds", () => {
  const wav = encodeWav(new Float32Array(16000 * 5).fill(2)), view = new DataView(wav.buffer);
  expect(wav.length).toBe(44 + 16000 * 3 * 2);
  expect([view.getUint32(24, true), view.getUint32(40, true), view.getInt16(44, true)]).toEqual([16000, 96000, 32767]);
});

test("a gesture raises a free hand but never one held by a real controller", () => {
  const preset = catalog.presets[0] as unknown as AvatarPreset;
  const hand = (tracked: boolean, gesture?: "wave") => {
    const instance = { preset, applyPose() {} } as any, target = { position: [0.3, 1, -0.3], orientation: [0, 0, 0, 1] } as any;
    let pose: any;
    for (let n = 0; n < 40; n++) pose = updateAvatarMotion(instance, {
      version: 2, sampleTime: n, root: { position: [0, 0, 0], orientation: [0, 0, 0, 1] },
      head: { position: [0, 1.65, 0], orientation: [0, 0, 0, 1] }, left: null, right: tracked ? target : null,
      tracking: { head: true, left: false, right: tracked }, locomotion: { velocity: [0, 0, 0], grounded: true, teleport: false },
    }, 0.016, { height: 0 }, "full", undefined, gesture && { name: gesture, seconds: 0.5 });
    return jointWorldTransforms(pose, preset).rightHand.position;
  };
  expect(hand(false, "wave")[1]).toBeGreaterThan(hand(false)[1] + 0.5);
  expect(hand(true, "wave")).toEqual(hand(true));
  // Clapping hands meet in front of the body and part again, after the arm's own smoothing.
  const instance = { preset, applyPose() {} } as any, gaps: number[] = [];
  for (let n = 0; n < 150; n++) {
    const joints = jointWorldTransforms(updateAvatarMotion(instance, {
      version: 2, sampleTime: n, root: { position: [0, 0, 0], orientation: [0, 0, 0, 1] }, head: null, left: null, right: null,
      tracking: { head: false, left: false, right: false }, locomotion: { velocity: [0, 0, 0], grounded: true, teleport: false },
    }, 1 / 60, { height: 0 }, "full", undefined, { name: "clap", seconds: n / 60 }), preset);
    if (n > 40) gaps.push(joints.rightHand.position[0] - joints.leftHand.position[0]);
  }
  expect(Math.min(...gaps)).toBeGreaterThan(0); expect(Math.min(...gaps)).toBeLessThan(0.1);
  expect(Math.max(...gaps)).toBeGreaterThan(0.2);
});

test("expressions are sent with face, gesture and voice, and a received one is shown on that visitor only", () => {
  let time = 1000;
  let accepted: any = { voice: true }, hearing = false;
  const request = vi.fn((_event, _payload, reply) => { reply(accepted); return true; }), report = vi.fn(), silenced = vi.fn(), stopped = vi.fn(), face = vi.fn(), later: (() => void)[] = [], playVoice = vi.fn(() => stopped);
  const target = { object3D: { quaternion: { clone: () => ({ invert() {} }) } }, setObject3D: vi.fn(), removeObject3D: vi.fn(), querySelector: () => ({ showAvatarExpression: face }) };
  const sprite = { position: { set: () => ({ applyQuaternion() {} }) }, dispose: vi.fn() };
  const expressions = createAvatarExpressions({
    document: { getElementById: (id: string) => (id === "camera-other" ? target : null) }, now: () => time,
    setTimeout: (run: () => void) => later.push(run), createEmoji: () => sprite, playVoice, canHear: () => hearing, onSilenced: silenced,
  } as any) as any;
  const voice = new Uint8Array([1]), custom = { emoji: "🎉", face: "laugh", gesture: "cheer", voice } as const;
  const result = (expression: object) => { expressions.play(expression, report); return report.mock.lastCall![0]; };
  expect(result(custom)).toBe("offline");
  expressions.init({ request }, "room", "me");
  expect(result(custom)).toBe("voice");
  expect(request).toHaveBeenCalledWith("expression", { room_id: "room", expression: "🎉", face: "laugh", gesture: "cheer", voice }, expect.any(Function), expect.any(Function));
  expect(playVoice).not.toHaveBeenCalled();
  expect(expressions.gesture()).toEqual({ name: "cheer", seconds: 0 });
  time += 500;
  expect(result(custom)).toBe("wait");
  accepted = { voice: false };
  expect(result(presetById("smile"))).toBe("sent");
  time += 500; accepted = null; // The server refuses a visitor who has not joined the room yet.
  expect(result(presetById("smile"))).toBe("offline");
  time += EXPRESSION_MS;
  expect(expressions.gesture()).toBeUndefined();

  expressions.handleSocketEvent({ userId: "me", expression: "🎉" });
  expect(target.setObject3D).not.toHaveBeenCalled();
  expressions.handleSocketEvent({ userId: "other", expression: "🎉", face: "laugh", voice });
  expect(target.setObject3D).toHaveBeenCalledWith("expression", sprite);
  expect(face).toHaveBeenCalledWith("laugh", expect.any(Number));
  // With the sound off a clip stays silent and is reported; with it on, a second clip replaces the first.
  expect([playVoice.mock.calls.length, silenced.mock.calls.length]).toEqual([0, 1]);
  hearing = true;
  expressions.handleSocketEvent({ userId: "other", expression: "🎉", face: "laugh", voice });
  expressions.handleSocketEvent({ userId: "other", expression: "🎉", face: "laugh", voice });
  expect([playVoice.mock.calls.length, stopped.mock.calls.length]).toEqual([2, 1]);
  expressions.silence();
  expect(stopped).toHaveBeenCalledTimes(2);
  later.forEach((run) => run());
  expect(target.removeObject3D).toHaveBeenCalledTimes(3);
  expect(sprite.dispose).toHaveBeenCalledTimes(3);
});

test("a custom expression survives a reload with its voice; damaged storage is ignored", () => {
  const mine = { id: "a", name: "반가워", emoji: "🎉", face: "laugh", gesture: "cheer", voice: new Uint8Array([0, 200, 255]) } as const;
  saveCustom([mine]);
  expect(loadCustom()).toEqual([mine]);
  localStorage.setItem("metamuseum.expressions.v1", '[{"id":"b","name":"x","emoji":"🎉","face":"evil","gesture":"wave"}]');
  expect(loadCustom()).toEqual([]);
  localStorage.setItem("metamuseum.expressions.v1", "{");
  expect(loadCustom()).toEqual([]);
});

test("presets, custom expressions and the webcam are separate and explained; voice needs the room's voice chat", async () => {
  saveCustom([{ id: "a", name: "반가워", emoji: "🎉", face: "laugh", gesture: "cheer", voice: new Uint8Array([1]) }]);
  let result = "sent";
  const play = vi.fn((_expression, report) => report(result)), onCustomize = vi.fn();
  const props = { play, pauseSpeaking: () => () => {}, silenced: false, voiceOn: false, hasBody: false, preview: () => ({}) as any, onCustomize };
  const view = render(<Expressions {...props} />);
  expect(screen.getByText(/감정표현을 누르거나/)).toBeInTheDocument();
  expect(screen.getByText(/전송되거나 저장되지 않습니다/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "미소" }));
  expect(play).toHaveBeenLastCalledWith(expect.objectContaining({ emoji: "😊", face: "smile" }), expect.any(Function));
  expect(screen.getByRole("status")).toHaveTextContent("😊 미소 보냄");

  fireEvent.click(screen.getByRole("button", { name: /^반가워(?! 편집)/ }));
  expect(play).toHaveBeenLastCalledWith(expect.objectContaining({ emoji: "🎉", voice: undefined }), expect.any(Function));
  expect(screen.getByRole("status")).toHaveTextContent("음성은 빠졌습니다");
  view.rerender(<Expressions {...props} voiceOn silenced />);
  expect(screen.getByRole("status")).toHaveTextContent("소리 켜기");
  fireEvent.click(screen.getByRole("button", { name: /^반가워(?! 편집)/ }));
  expect(play).toHaveBeenLastCalledWith(expect.objectContaining({ voice: new Uint8Array([1]) }), expect.any(Function));
  result = "offline";
  fireEvent.click(screen.getByRole("button", { name: "미소" }));
  expect(screen.getByRole("status")).toHaveTextContent("보내지 못했습니다");

  fireEvent.click(screen.getByRole("button", { name: "사람 아바타로 바꾸기" }));
  expect(onCustomize).toHaveBeenCalled();
  // Another tab adds one meanwhile: saving here must keep it.
  saveCustom([...loadCustom(), { id: "b", name: "다른 탭", emoji: "🔥", face: "none", gesture: "none" }]);
  fireEvent.click(screen.getByRole("button", { name: "만들기" }));
  fireEvent.change(screen.getByLabelText("이름"), { target: { value: " 최고 " } });
  fireEvent.click(screen.getByRole("button", { name: "👍" }));
  fireEvent.click(screen.getByRole("button", { name: "저장" }));
  expect(loadCustom().map((e) => [e.name, e.emoji])).toEqual([["반가워", "🎉"], ["다른 탭", "🔥"], ["최고", "👍"]]);
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("recording mutes a live voice chat until the clip is done, also when it fails", async () => {
  const order: string[] = [];
  let finish = (_clip: Uint8Array) => {};
  clips.recordClip.mockImplementation(async () => { order.push("record"); return { stop() {}, done: new Promise((resolve) => { finish = resolve; }) }; });
  render(<Expressions play={vi.fn()} pauseSpeaking={() => { order.push("mute"); return () => order.push("speak"); }} silenced={false}
    voiceOn hasBody preview={() => ({}) as any} onCustomize={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: "만들기" }));
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: /녹음/ })); });
  expect(order).toEqual(["mute", "record"]);
  await act(async () => finish(new Uint8Array([1])));
  expect(order).toEqual(["mute", "record", "speak"]);
  clips.recordClip.mockRejectedValue(new Error("no recorder"));
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: /다시 녹음/ })); });
  expect(order.slice(3)).toEqual(["mute", "speak"]);
  expect(screen.getByRole("alert")).toHaveTextContent("이 브라우저에서는 녹음할 수 없습니다");
});

test("the camera is released when recognition cannot start, and an unable browser is told so before asking for it", async () => {
  const track = { stop: vi.fn() }, stream = { getTracks: () => [track], getVideoTracks: () => [track] };
  const getUserMedia = vi.fn(async () => stream), onError = vi.fn();
  const start = () => startWebcam({ video: { play: async () => {} } as any, signal: new AbortController().signal, onReady() {}, onSample() {}, onError });
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
  await start();
  expect(onError).toHaveBeenLastCalledWith("unsupported");
  expect(getUserMedia).not.toHaveBeenCalled();
  vi.stubGlobal("OffscreenCanvas", class { getContext() { return {}; } });
  vi.stubGlobal("Worker", class { constructor() { throw new Error("blocked"); } });
  await start();
  expect(onError).toHaveBeenLastCalledWith("model");
  expect(track.stop).toHaveBeenCalled();
});
