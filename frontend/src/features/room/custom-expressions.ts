import { FACES, GESTURES, type Expression } from "../../avatar/expressions";

/** Kept in this browser only: the server relays voice clips but never stores them. */
const KEY = "metamuseum.expressions.v1";
export const MAX_CUSTOM = 8;
export type CustomExpression = Expression & { id: string; name: string };

export function loadCustom(): CustomExpression[] {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return saved.filter((e: any) => typeof e?.id === "string" && typeof e.name === "string" && typeof e.emoji === "string"
      && FACES.includes(e.face) && GESTURES.includes(e.gesture)).slice(0, MAX_CUSTOM)
      .map(({ id, name, emoji, face, gesture, voice }: any) => ({ id, name, emoji, face, gesture,
        voice: typeof voice === "string" ? Uint8Array.from(atob(voice), (c) => c.charCodeAt(0)) : undefined }));
  } catch { return []; }
}

/** Throws when the browser refuses, for example in a full or blocked storage. */
export function saveCustom(list: CustomExpression[]) {
  localStorage.setItem(KEY, JSON.stringify(list.map((e) => ({ ...e,
    voice: e.voice && btoa(Array.from(e.voice, (byte) => String.fromCharCode(byte)).join("")) }))));
}
