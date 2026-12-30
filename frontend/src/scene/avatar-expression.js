/* Avatar expressions: an emoji above the head, a face and arm movement on human avatars, and an optional voice clip. */
import { EXPRESSION_MS, FACES, presetById } from '../avatar/expressions';
import { placeEmoji } from './legacy/rendering/scene.js';

/** Drawn from the visitor's own emoji font; the 3D text font has no emoji. */
export function createEmojiSprite(THREE, document, emoji) {
  const canvas = document.createElement('canvas'), size = canvas.width = canvas.height = 128;
  const context = canvas.getContext('2d');
  context.fillStyle = '#ffffffe6';
  context.beginPath(); context.arc(size / 2, size / 2, size / 2 - 2, 0, Math.PI * 2); context.fill();
  context.font = '78px sans-serif'; context.textAlign = 'center'; context.textBaseline = 'middle';
  context.fillStyle = '#202c30'; context.fillText(emoji, size / 2, size / 2 + 6);
  const map = new THREE.CanvasTexture(canvas); map.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map, depthWrite: false }));
  sprite.scale.setScalar(0.34);
  sprite.dispose = () => { map.dispose(); sprite.material.dispose(); };
  return sprite;
}

/** `canHear` follows the visitor's own sound controls; `onSilenced` reports a clip they did not hear. */
export function createAvatarExpressions({ document, setTimeout, now, createEmoji, playVoice, canHear, onSilenced }) {
  let socketClient = null;
  let roomId = null;
  let userId = null;
  let own = null;
  let readyAt = 0;
  let voiceReadyAt = 0;
  const shown = new Map();
  const clips = new Map();

  function hear(id, voice) {
    if (!canHear()) return false;
    clips.get(id)?.();
    const stop = playVoice(voice, () => { if (clips.get(id) === stop) clips.delete(id); });
    clips.set(id, stop);
    return true;
  }
  function silence() {
    for (const stop of [...clips.values()]) stop();
    clips.clear();
  }

  /** Reports 'voice' or 'sent' once the server passed it on with or without the clip, 'offline' when it did not, and
   * 'wait' when it came sooner than the server relays (realtime/expressions.py). */
  function play({ emoji, face, gesture, voice }, report = (_result) => {}) {
    if (now() < (voice ? Math.max(readyAt, voiceReadyAt) : readyAt)) return report('wait');
    const reply = (accepted) => {
      if (voice && accepted?.voice) hear(userId, voice);
      report(!accepted ? 'offline' : accepted.voice ? 'voice' : 'sent');
    };
    if (!socketClient?.request('expression', { room_id: roomId, expression: emoji, face, gesture, ...(voice && { voice }) }, reply, () => report('offline'))) return report('offline');
    own = { gesture, startedAt: now() };
    readyAt = now() + 400;
    if (voice) voiceReadyAt = now() + 2300;
  }

  /** The owner's arms carry the gesture; other visitors receive it as ordinary avatar movement. */
  function gesture() {
    const seconds = own ? (now() - own.startedAt) / 1000 : Infinity;
    return seconds * 1000 < EXPRESSION_MS ? { name: own.gesture, seconds } : undefined;
  }

  function remove(id) {
    const { target, sprite } = shown.get(id) ?? {};
    if (!sprite) return;
    shown.delete(id);
    target.removeObject3D('expression');
    sprite.dispose();
  }

  function handleSocketEvent({ userId: id, expression, face, voice }) {
    if (id === userId) return;
    const target = document.getElementById(`camera-${id}`);
    if (!target) return;
    remove(id);
    const sprite = createEmoji(expression);
    placeEmoji(sprite, target.object3D);
    target.setObject3D('expression', sprite);
    shown.set(id, { target, sprite });
    setTimeout(() => { if (shown.get(id)?.sprite === sprite) remove(id); }, EXPRESSION_MS);
    target.querySelector('.remote-avatar')?.showAvatarExpression?.(FACES.includes(face) ? face : 'none', globalThis.performance.now());
    if (voice && !hear(id, voice)) onSilenced();
  }

  function init(nextSocketClient, nextRoomId, nextUserId) {
    socketClient = nextSocketClient;
    roomId = nextRoomId;
    userId = nextUserId;
  }

  return {
    init,
    play,
    gesture,
    onHandRaiseDetected: () => play(presetById('wave')),
    handleSocketEvent,
    silence,
    destroy() { silence(); for (const id of [...shown.keys()]) remove(id); },
  };
}
