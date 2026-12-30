import type { Vec3 } from "./types";

export const FACES = ["none", "smile", "laugh", "surprise", "sad", "angry"] as const;
export const GESTURES = ["none", "wave", "clap", "thumbsup", "cheer"] as const;
export type Face = (typeof FACES)[number];
export type Gesture = (typeof GESTURES)[number];
/** The server accepts exactly these values: backend/metamuseum/realtime/expressions.py */
export type Expression = { emoji: string; face: Face; gesture: Gesture; voice?: Uint8Array };
export type Preset = Expression & { id: string; ko: string; en: string };
export const EXPRESSION_MS = 3000;

const preset = (id: string, emoji: string, ko: string, en: string, face: Face, gesture: Gesture): Preset => ({ id, emoji, ko, en, face, gesture });
export const PRESETS = [
  preset("smile", "😊", "미소", "Smile", "smile", "none"),
  preset("laugh", "😂", "웃음", "Laugh", "laugh", "none"),
  preset("surprise", "😮", "놀람", "Surprise", "surprise", "none"),
  preset("sad", "😢", "슬픔", "Sad", "sad", "none"),
  preset("angry", "😠", "화남", "Angry", "angry", "none"),
  preset("wave", "👋", "인사", "Wave", "smile", "wave"),
  preset("clap", "👏", "박수", "Clap", "smile", "clap"),
  preset("thumbsup", "👍", "좋아요", "Thumbs up", "smile", "thumbsup"),
];
export const presetById = (id: string) => PRESETS.find((p) => p.id === id)!;

/** Where a gesture holds the hand, in the shoulder's own axes: +Y up, -Z forward, `out` away from the body. */
export function gestureHand(gesture: Gesture, side: "left" | "right", seconds: number): { hand: Vec3; elbow: Vec3 } | null {
  const out = side === "left" ? -1 : 1, swing = Math.sin(seconds * Math.PI * 4);
  if (gesture === "clap") // Aims past the middle: the arm's smoothing (motion.ts) keeps the hands from crossing.
    return { hand: [out * (0.3 * Math.abs(Math.sin(seconds * Math.PI * 2)) - 0.3), -0.1, -0.3], elbow: [out * 0.4, -0.5, 0] };
  if (gesture === "cheer")
    return { hand: [out * 0.2, 0.44 + 0.04 * swing, -0.06], elbow: [out * 0.6, 0.1, 0] };
  if (side === "left") return null;
  if (gesture === "wave") return { hand: [0.28 + 0.12 * swing, 0.36, -0.14], elbow: [0.6, -0.3, 0] };
  if (gesture === "thumbsup") return { hand: [0.02, -0.02, -0.42], elbow: [0.3, -0.5, 0] };
  return null;
}

type Scores = Record<string, number>;
/** Names the preset a webcam sample shows. Input: MediaPipe blendshape scores and hand sign names. */
export function classifySample(face: Scores, signs: string[]): string | null {
  if (signs.includes("Thumb_Up")) return "thumbsup";
  if (signs.includes("Open_Palm")) return "wave";
  const both = (name: string) => ((face[`${name}Left`] ?? 0) + (face[`${name}Right`] ?? 0)) / 2;
  const jaw = face.jawOpen ?? 0, brows = face.browInnerUp ?? 0;
  if (both("mouthSmile") > 0.45) return jaw > 0.3 ? "laugh" : "smile";
  if (jaw > 0.3 && Math.max(brows, both("eyeWide")) > 0.25) return "surprise";
  if (both("browDown") > 0.45) return "angry";
  if (both("mouthFrown") > 0.3 || ((face.mouthShrugLower ?? 0) > 0.4 && brows > 0.4)) return "sad";
  return null;
}
/** Two equal samples in a row count; a held expression repeats when the last one has run out. */
export function createSampleFilter() {
  let candidate: string | null = null, shown: string | null = null, shownAt = -Infinity;
  return (id: string | null, now: number): string | null => {
    const steady = id === candidate;
    candidate = id;
    if (!steady) return null;
    if (!id) { shown = null; return null; }
    if (id === shown && now - shownAt < EXPRESSION_MS) return null;
    shown = id; shownAt = now;
    return id;
  };
}
