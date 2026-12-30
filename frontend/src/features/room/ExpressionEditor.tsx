import { useEffect, useRef, useState } from "react";
import { useI18n } from "../../app/i18n";
import { AvatarPreview } from "../avatar/AvatarPreview";
import type { AvatarAppearanceV2, AvatarPreset } from "../../avatar/types";
import type { Expression, Face, Gesture } from "../../avatar/expressions";
import { CLIP_SECONDS, playClip, recordClip } from "../../scene/voice-clip";
import type { CustomExpression } from "./custom-expressions";
import "../avatar/avatar-editor.css";

const EMOJI = ["😊", "😂", "🥰", "😎", "🤔", "😮", "😢", "😠", "😴", "🥳", "🤯", "🙏", "👋", "👏", "👍", "💪", "❤️", "🔥", "🎉", "✨", "🎨", "🤖"];

export function ExpressionEditor({ initial, avatar, pauseSpeaking, onSave, onDelete, onClose }: {
  initial?: CustomExpression;
  avatar: { preset: AvatarPreset; appearance: AvatarAppearanceV2 };
  pauseSpeaking(): () => void;
  /** Returns an error to show, or nothing when saved. */
  onSave(expression: CustomExpression): string | void;
  onDelete?(): string | void;
  onClose(): void;
}) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState<CustomExpression>(() => initial ?? { id: crypto.randomUUID(), name: "", emoji: EMOJI[0], face: "smile", gesture: "wave" });
  const [played, setPlayed] = useState<Pick<Expression, "face" | "gesture">>();
  const [recording, setRecording] = useState<"idle" | "waiting" | "on">("idle");
  const [error, setError] = useState("");
  const recorder = useRef<{ stop(): void }>(undefined), stopClip = useRef<() => void>(undefined), open = useRef(true);
  useEffect(() => {
    dialog.current?.showModal();
    open.current = true;
    return () => { open.current = false; recorder.current?.stop(); stopClip.current?.(); };
  }, []);
  const patch = (next: Partial<CustomExpression>) => setDraft((d) => ({ ...d, ...next }));
  const hear = () => { stopClip.current?.(); if (draft.voice) stopClip.current = playClip(draft.voice); };
  async function record() {
    setError(""); setRecording("waiting"); stopClip.current?.();
    // Practice takes must not go out through a live voice chat.
    const speakAgain = pauseSpeaking();
    try {
      const clip = await recordClip();
      recorder.current = clip;
      if (!open.current) clip.stop(); else setRecording("on");
      const voice = await clip.done;
      if (open.current) patch({ voice });
    } catch (reason: any) {
      if (open.current) setError(["NotAllowedError", "NotFoundError", "NotReadableError"].includes(reason?.name)
        ? t("마이크를 쓸 수 없습니다. 연결과 브라우저 권한을 확인하세요.", "The microphone is unavailable. Check its connection and the browser's permission.")
        : t("이 브라우저에서는 녹음할 수 없습니다. 음성 없이 저장할 수 있습니다.", "This browser cannot record. You can still save the expression without a voice."));
    } finally {
      speakAgain();
      recorder.current = undefined;
      if (open.current) setRecording("idle");
    }
  }
  const faces: Record<Face, string> = { none: t("그대로", "Unchanged"), smile: t("미소", "Smile"), laugh: t("웃음", "Laugh"), surprise: t("놀람", "Surprise"), sad: t("슬픔", "Sad"), angry: t("화남", "Angry") };
  const gestures: Record<Gesture, string> = { none: t("없음", "None"), wave: t("손 흔들기", "Wave"), clap: t("박수", "Clap"), thumbsup: t("엄지 척", "Thumbs up"), cheer: t("두 팔 들기", "Cheer") };
  const options = (labels: Record<string, string>) => Object.entries(labels).map(([value, label]) => <option key={value} value={value}>{label}</option>);
  const title = initial ? t("감정표현 편집", "Edit expression") : t("감정표현 만들기", "Create an expression");
  return (
    <dialog ref={dialog} className="avatar-editor expression-editor" aria-label={title} onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <h2>{title}</h2>
      <form className="avatar-editor-form" onSubmit={(e) => { e.preventDefault(); const problem = onSave({ ...draft, name: draft.name.trim() }); if (problem) setError(problem); }}>
        <div className="avatar-editor-body">
          <div className="avatar-editor-preview">
            <AvatarPreview {...avatar} expression={played} />
          </div>
          <div className="avatar-editor-options">
            <label>{t("이름", "Name")}
              <input required maxLength={12} value={draft.name} onChange={(e) => patch({ name: e.target.value })} placeholder={t("예: 반가워요", "e.g. Hello there")} />
            </label>
            <fieldset className="emoji-choice">
              <legend>{t("머리 위 이모지", "Emoji above your head")}</legend>
              {EMOJI.map((emoji) => (
                <button type="button" key={emoji} aria-pressed={draft.emoji === emoji} onClick={() => patch({ emoji })}>{emoji}</button>
              ))}
            </fieldset>
            <div className="expression-fields">
              <label>{t("얼굴", "Face")}<select value={draft.face} onChange={(e) => patch({ face: e.target.value as Face })}>{options(faces)}</select></label>
              <label>{t("동작", "Gesture")}<select value={draft.gesture} onChange={(e) => patch({ gesture: e.target.value as Gesture })}>{options(gestures)}</select></label>
            </div>
            <div className="expression-voice" role="group" aria-label={t("음성", "Voice")}>
              <strong>{t("음성 (최대 {n}초)", "Voice (up to {n} seconds)", { n: CLIP_SECONDS })}</strong>
              {recording === "on"
                ? <button type="button" className="recording" onClick={() => recorder.current?.stop()}>⏹ {t("녹음 끝내기", "Stop recording")}</button>
                : <button type="button" disabled={recording === "waiting"} onClick={() => void record()}>🎙️ {draft.voice ? t("다시 녹음", "Record again") : t("녹음", "Record")}</button>}
              {draft.voice && recording === "idle" && <>
                <button type="button" onClick={hear}>▶ {t("듣기", "Listen")}</button>
                <button type="button" onClick={() => patch({ voice: undefined })}>{t("음성 지우기", "Remove voice")}</button>
              </>}
              <p>{t("녹음은 이 브라우저에만 저장됩니다. 사용할 때 방의 음성 채팅이 켜져 있으면, 소리를 켠 사람들에게 들립니다.", "The recording is kept in this browser only. When you use it while voice chat is on in the room, people who have their sound on hear it.")}</p>
            </div>
          </div>
        </div>
        {error && <p className="avatar-editor-error" role="alert">{error}</p>}
        <div className="avatar-editor-actions">
          <button className="primary" disabled={recording !== "idle" || !draft.name.trim()}>{t("저장", "Save")}</button>
          <button type="button" disabled={recording !== "idle"} onClick={() => { setPlayed({ face: draft.face, gesture: draft.gesture }); hear(); }}>▶ {t("미리보기", "Preview")}</button>
          {onDelete && <button type="button" onClick={() => setError(onDelete() || "")}>{t("삭제", "Delete")}</button>}
          <button type="button" onClick={onClose}>{t("취소", "Cancel")}</button>
        </div>
      </form>
    </dialog>
  );
}
