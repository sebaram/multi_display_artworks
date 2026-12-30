import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { useI18n } from "../../app/i18n";
import { PRESETS, createSampleFilter, presetById, type Expression } from "../../avatar/expressions";
import type { AvatarAppearanceV2, AvatarPreset } from "../../avatar/types";
import { startWebcam, type WebcamProblem } from "../../scene/webcam-expressions";
import { ExpressionEditor } from "./ExpressionEditor";
import { MAX_CUSTOM, loadCustom, saveCustom, type CustomExpression } from "./custom-expressions";
import { Menu } from "./Menu";

type Props = {
  play(expression: Expression, report: (result: "voice" | "sent" | "offline" | "wait") => void): void;
  /** Mutes a live voice chat while a clip is recorded; call the result to go on speaking. */
  pauseSpeaking(): () => void;
  /** A clip arrived while this visitor had the sound off. */
  silenced: boolean;
  /** The administrator's voice switch for this room. */
  voiceOn: boolean;
  /** Only human avatars have a face and arms. */
  hasBody: boolean;
  preview(): { preset: AvatarPreset; appearance: AvatarAppearanceV2 };
  onCustomize(): void;
};
const HINT_KEY = "metamuseum.expressions.hint";
const firstVisit = () => {
  try {
    if (localStorage.getItem(HINT_KEY)) return false;
    localStorage.setItem(HINT_KEY, "1");
    return true;
  } catch { return false; }
};

export function Expressions({ play, pauseSpeaking, silenced, voiceOn, hasBody, preview, onCustomize }: Props) {
  const { t } = useI18n();
  const [custom, setCustom] = useState(loadCustom);
  const [editing, setEditing] = useState<CustomExpression | "new">();
  const [webcam, setWebcam] = useState(false);
  // An object, so repeating the same words starts the time on screen again.
  const [message, setMessage] = useState<{ text: string }>();
  const say = (text: string) => setMessage({ text });
  const [hint, setHint] = useState(firstVisit);
  useEffect(() => {
    if (!hint) return;
    const timer = setTimeout(() => setHint(false), 12000);
    return () => clearTimeout(timer);
  }, [hint]);
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(undefined), 3500);
    return () => clearTimeout(timer);
  }, [message]);
  useEffect(() => {
    if (silenced) say(t("🔇 음성이 있는 감정표현이 왔습니다. '소리 켜기'를 누르면 다음부터 들립니다", "🔇 Someone sent an expression with a voice. Press Sound on to hear the next one"));
  }, [silenced]);
  useEffect(() => {
    // Another tab of this browser shares the list.
    const refresh = () => setCustom(loadCustom());
    addEventListener("storage", refresh);
    return () => removeEventListener("storage", refresh);
  }, []);
  function send(expression: Expression, name: string, byWebcam = false) {
    setHint(false);
    play(voiceOn ? expression : { ...expression, voice: undefined }, (result) => {
      const label = `${expression.emoji} ${name}`;
      if (result === "wait") { if (!byWebcam) say(t("잠시 뒤에 다시 눌러 주세요", "Wait a moment, then press again")); }
      else if (result === "offline") say(t("방에 연결되지 않아 보내지 못했습니다", "Not sent: the room is not connected"));
      else if (!expression.voice || result === "voice") say(t("{label} 보냄", "{label} sent", { label }));
      else if (!voiceOn) say(t("{label} 보냄 · 방의 음성 채팅이 꺼져 있어 음성은 빠졌습니다", "{label} sent without the voice: voice chat is off in this room", { label }));
      else say(t("{label} 보냄 · 다른 음성과 겹쳐 음성은 빠졌습니다", "{label} sent without the voice: another one was playing", { label }));
    });
  }
  /** Changes the saved list, not this tab's copy of it; another tab may have changed it. */
  function store(change: (list: CustomExpression[]) => CustomExpression[]) {
    const next = change(loadCustom());
    if (next.length > MAX_CUSTOM) return t("감정표현은 {n}개까지 저장할 수 있습니다.", "You can save up to {n} expressions.", { n: MAX_CUSTOM });
    try { saveCustom(next); } catch { return t("이 브라우저에 저장하지 못했습니다. 저장 공간이나 개인정보 보호 설정을 확인하세요.", "Could not save in this browser. Check its storage space or privacy settings."); }
    setCustom(next); setEditing(undefined);
  }
  const edited = editing === "new" ? undefined : editing;
  return (
    <>
      <Menu icon="😀" label={t("감정표현", "Express")}>
        {/* Stays open after a choice, so several can be sent in a row. */}
        <div className="expression-panel" onClick={(e) => { if (!(e.target as HTMLElement).closest("[data-close]")) e.stopPropagation(); }}>
          <div className="expression-grid">
            {PRESETS.map((p) => (
              <button key={p.id} data-icon={p.emoji} onClick={() => send(p, t(p.ko, p.en))}>{t(p.ko, p.en)}</button>
            ))}
          </div>
          <h3>{t("내 감정표현", "My expressions")}</h3>
          <div className="expression-grid">
            {custom.map((e) => (
              <div key={e.id}>
                <button data-icon={e.emoji} onClick={() => send(e, e.name)}>{e.name}{e.voice && <small aria-label={t("음성 있음", "has voice")}>🎙️</small>}</button>
                <button className="expression-edit" data-close onClick={() => setEditing(e)} aria-label={t("{name} 편집", "Edit {name}", { name: e.name })}>✏️</button>
              </div>
            ))}
            {custom.length < MAX_CUSTOM && <button data-icon="➕" data-close onClick={() => setEditing("new")}>{t("만들기", "Create")}</button>}
          </div>
          {!hasBody && (
            <p>{t("지금 아바타는 얼굴과 팔이 없어 이모지와 음성만 보입니다.", "Your avatar has no face or arms, so others get only the emoji and voice.")}{" "}
              <button className="link" data-close onClick={onCustomize}>{t("사람 아바타로 바꾸기", "Choose a human avatar")}</button></p>
          )}
        </div>
      </Menu>
      <Menu icon="📷" label={t("웹캠 표정", "Webcam")} live={webcam}>
        <div className="expression-panel">
          <p>{t("웹캠으로 내 표정과 손짓을 알아보고 같은 감정표현을 자동으로 보냅니다.", "Recognises your face and hand signs with the webcam and sends the matching expression for you.")}</p>
          <p className="expression-signs">{["smile", "laugh", "surprise", "sad", "angry"].map((id) => presetById(id).emoji).join(" ")} · 🖐 → 👋 · 👍</p>
          <p>{t("🔒 영상은 이 기기에서만 처리되고 전송되거나 저장되지 않습니다. 처음 켤 때 약 23MB를 내려받습니다.", "🔒 Video is processed on this device only and is never sent or stored. Downloads about 23 MB the first time.")}</p>
          <button className="expression-switch" onClick={() => { setHint(false); setWebcam(!webcam); }}>{webcam ? t("웹캠 끄기", "Turn webcam off") : t("웹캠 켜기", "Turn webcam on")}</button>
        </div>
      </Menu>
      {webcam && <WebcamCard onExpression={(id) => { const p = presetById(id); send(p, t(p.ko, p.en), true); }} onClose={() => setWebcam(false)} />}
      {hint && <p className="expression-note hint">{t("👇 감정표현을 누르거나 웹캠으로 내 표정을 전해 보세요", "👇 Press Express, or show your own face with Webcam")}</p>}
      <div className="expression-status" role="status">{message && <p className="expression-note">{message.text}</p>}</div>
      {editing && <ExpressionEditor key={edited?.id ?? "new"} initial={edited} avatar={preview()} pauseSpeaking={pauseSpeaking} onClose={() => setEditing(undefined)}
        onSave={(e) => edited && !loadCustom().some((c) => c.id === e.id)
          ? t("다른 탭에서 삭제된 감정표현입니다.", "This expression was deleted in another tab.")
          : store((list) => (edited ? list.map((c) => (c.id === e.id ? e : c)) : [...list, e]))}
        onDelete={edited && (() => store((list) => list.filter((c) => c.id !== edited.id)))} />}
    </>
  );
}

function WebcamCard({ onExpression, onClose }: { onExpression(id: string): void; onClose(): void }) {
  const { t } = useI18n();
  const video = useRef<HTMLVideoElement>(null), send = useRef(onExpression), close = useRef(onClose);
  send.current = onExpression; close.current = onClose;
  const [state, setState] = useState<"loading" | "on" | WebcamProblem>("loading");
  const [seen, setSeen] = useState<string | null>(null);
  useEffect(() => {
    const abort = new AbortController(), filter = createSampleFilter();
    void startWebcam({
      video: video.current!, signal: abort.signal, onReady: () => setState("on"), onError: setState,
      onSample(id) {
        setSeen(id);
        const next = filter(id, performance.now());
        if (next) send.current(next);
      },
    });
    // The off button cannot be reached inside VR or AR.
    const scene = document.querySelector("a-scene"), leave = () => close.current();
    scene?.addEventListener("enter-vr", leave);
    return () => { abort.abort(); scene?.removeEventListener("enter-vr", leave); };
  }, []);
  const preset = seen && presetById(seen);
  const failed = state !== "loading" && state !== "on";
  return (
    <section className="webcam-card" aria-label={t("웹캠 표정", "Webcam expressions")}>
      <video ref={video} muted playsInline hidden={failed} />
      <p role={failed ? "alert" : undefined}>
        {state === "loading" ? t("준비하는 중…", "Getting ready…")
          : state === "camera" ? t("카메라를 쓸 수 없습니다. 브라우저의 카메라 권한을 확인하세요.", "The camera is unavailable. Check the browser's camera permission.")
          : state === "unsupported" ? t("이 브라우저에서는 웹캠 표정을 쓸 수 없습니다. 최신 Chrome이나 Edge, Safari 17 이상에서 열어 주세요.", "This browser cannot run webcam recognition. Use a current Chrome or Edge, or Safari 17 or later.")
          : state === "model" ? t("표정 인식을 시작하지 못했습니다. 연결을 확인하고 다시 켜세요.", "Recognition could not start. Check your connection and turn it on again.")
          : preset ? `${preset.emoji} ${t(preset.ko, preset.en)}` : t("표정을 지어 보세요", "Make a face or a hand sign")}
      </p>
      <button onClick={onClose}>{failed ? t("닫기", "Close") : t("끄기", "Turn off")}</button>
    </section>
  );
}

export function mountExpressions(slot: HTMLElement, initial: Props) {
  // Its own child, so the room page can remove the slot itself.
  const host = document.createElement("div"); host.className = "dock-slot"; slot.append(host);
  const root = createRoot(host);
  let props = initial;
  const render = () => root.render(<Expressions {...props} />);
  render();
  return {
    update(next: Partial<Props>) {
      if (Object.entries(next).every(([key, value]) => (props as any)[key] === value)) return;
      props = { ...props, ...next }; render();
    },
    // The room page calls this while React is still removing the page itself.
    close() { host.remove(); setTimeout(() => root.unmount()); },
  };
}
