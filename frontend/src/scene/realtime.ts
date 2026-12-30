import { io } from "socket.io-client";
import { createLifetime } from "./lifetime";
import {
  openVisitorSession,
  createTabMarker,
  replaceVisitorSession,
  updateVisitorSession,
} from "./legacy/visitor-session.js";
import { createAvatarEntity } from "./legacy/avatar-renderer.js";
import { createSceneRenderer } from "./legacy/rendering/scene.js";
import { createPosePublisher } from "./legacy/core/pose-publisher.js";
import {
  bootstrapRoomRealtime,
  bootstrapRoomProfile,
} from "./legacy/application.js";
import { createRenderLoop } from "./legacy/rendering/render-loop.js";
import { mountMinimap } from "./legacy/minimap.js";
import { mountHandTracking } from "./legacy/interaction/hand-tracking.js";
import { createAvatarExpressions, createEmojiSprite } from "./avatar-expression.js";
import { playClip } from "./voice-clip";
import { mountExpressions } from "../features/room/Expressions";
import { createVoiceChat } from "./voice-chat.js";
import { createRoomEffects } from "./room-effects.js";
import { mountShare } from "./legacy/ui/share.js";
import { mountSyncDebug } from "./legacy/ui/sync-debug.js";
import qrcode from "qrcode-generator";
import { api, write, refreshCsrf } from "../api/client";
import { loadAvatarCatalog } from '../avatar/catalog';
import { normalizeAppearance, resolveSavedProfile } from '../avatar/appearance';
import { mountAvatarEditor, type SavedAvatar } from '../features/avatar/AvatarEditor';
import { mountAvatarXRPanel } from '../features/avatar/xr-panel';
import { createAvatarInstance } from '../avatar/resources';
import { updateAvatarMotion } from '../avatar/motion';
import { createRemoteAvatarDisplay } from '../avatar/display';
import { avatarSocketParser } from '../avatar/socket-parser';
import { AvatarPoseBuffer, avatarPoseChanged, sub, mul } from '../avatar/pose';
import { mountAvatarXRInput } from '../avatar/xr-scene';
import { createAvatarPoseTransport } from '../avatar/transport';
import { createSceneGaze } from '../avatar/gaze-scene';
import type { AvatarInstance, AvatarPoseV2, Vec3, Quat } from '../avatar/types';
import type { RoomScene } from "../api/types";
export async function startRealtime(
  scene: any,
  data: RoomScene,
  onWallEvent?: (event: string, payload: any) => void,
  signal?: AbortSignal,
) {
  const socketCsrf = await refreshCsrf();
  const catalog = await loadAvatarCatalog();
  let saved = await api<SavedAvatar>('/api/v1/me/avatar');
  if (signal?.aborted) return { dispose() {} };
  const life = createLifetime(),
    timeouts = new Set<number>();
  const timer = (fn: () => void, ms: number) => {
    const id = window.setTimeout(() => {
      timeouts.delete(id);
      if (!life.disposed) fn();
    }, ms);
    timeouts.add(id);
    return id;
  };
  life.add(() => timeouts.forEach(clearTimeout));
  const deps = {
    storage: sessionStorage,
    fetch: window.fetch.bind(window),
    location,
    history,
    avatarIds: data.avatarCatalog,
    visitorCapabilityUrl: data.visitorCapabilityUrl,
  };
  const owned = await openVisitorSession({
    ...deps,
    tab: window,
    createMarker: () => createTabMarker({ crypto }),
    createProbeId: () => createTabMarker({ crypto }),
    createBroadcastChannel: (name: string) => new BroadcastChannel(name),
    scheduleTimeout: window.setTimeout.bind(window),
    clearScheduledTimeout: window.clearTimeout.bind(window),
  });
  life.add(owned.release);
  if (signal?.aborted) {
    life.dispose();
    return { dispose: life.dispose };
  }
  signal?.addEventListener("abort", life.dispose, { once: true });
  life.add(() => signal?.removeEventListener("abort", life.dispose));
  let visitor = owned.visitorSession;
  visitor.profile = resolveSavedProfile(visitor.profile, saved, sessionStorage, catalog);
  updateVisitorSession({ storage: sessionStorage, visitorSession: visitor });
  let closeEditor: (() => void) | undefined;
  life.add(() => closeEditor?.());
  async function saveAppearance(draft: any, scope = saved) {
    const appearance = normalizeAppearance(draft.appearance ?? draft, catalog);
    await refreshCsrf();
    saved = await write('/api/v1/me/avatar', 'PUT', {
      appearance, expectedRevision: scope.revision, ownerScopeToken: scope.ownerScopeToken,
    });
    return { ...draft, appearance: saved.appearance, avatarId: appearance.presetId, color: appearance.colors.top };
  }
  const publisher = createPosePublisher();
  const renderer = createSceneRenderer({
    document,
    scene,
    selfId: visitor.visitorId,
    createAvatarEntity: (profile: any) => createAvatarEntity(profile, document),
  });
  life.add(renderer.destroy);
  const expressions = createAvatarExpressions({
    document,
    setTimeout: timer,
    now: () => performance.now(),
    createEmoji: (emoji: string) => createEmojiSprite((window as any).AFRAME.THREE, document, emoji),
    playVoice: playClip,
    canHear: () => canHear(),
    onSilenced: () => expressionUI?.update({ silenced: true }),
  });
  life.add(expressions.destroy);
  const voice = createVoiceChat({
    document,
    navigator,
    fetch: window.fetch.bind(window),
    setTimeout: timer,
    RTCPeerConnection: window.RTCPeerConnection,
    MediaRecorder: window.MediaRecorder,
    AudioContext: window.AudioContext,
  });
  life.add(voice.destroy);
  // Clips are heard by visitors who turned the room's sound on or joined the voice chat.
  let soundOn = false;
  const canHear = () => soundOn || voice.active();
  const effects = createRoomEffects({
    document,
    fetch: window.fetch.bind(window),
    setTimeout: timer,
  });
  life.add(effects.destroy);
  let client: any;
  const customize = () => {
    if (closeEditor) return;
    let scope = saved;
    closeEditor = mountAvatarEditor({
      catalog, initial: normalizeAppearance(panel.profile.appearance ?? panel.profile, catalog),
      onApply: async appearance => { panel.applyProfile(await saveAppearance({ ...panel.profile, appearance }, scope)); },
      onReload: async () => {
        // Cancel must leave the public profile and its saved scope together.
        scope = await api<SavedAvatar>('/api/v1/me/avatar');
        return resolveSavedProfile(panel.profile, scope, sessionStorage, catalog).appearance;
      },
      onClose: () => { closeEditor = undefined; },
    });
  };
  const panel: any = bootstrapRoomProfile({
    bootstrapData: data,
    visitorSession: visitor,
    document,
    persistAppearance: saveAppearance,
    onCustomize: customize,
    persistVisitorSession: (nextVisitor: any = visitor) => {
      visitor = nextVisitor;
      updateVisitorSession({
        storage: sessionStorage,
        visitorSession: visitor,
      });
    },
    onNewVisitor: async () => {
      await replaceVisitorSession({ ...deps, tabMarker: visitor.tabMarker });
      location.reload();
    },
  });
  life.add(panel.destroy);
  life.add(mountAvatarXRPanel({ scene, catalog,
    current: () => normalizeAppearance(panel.profile.appearance ?? panel.profile, catalog),
    apply: async appearance => { panel.applyProfile(await saveAppearance({ ...panel.profile, appearance })); },
  }));
  const expressionSlot = document.getElementById("room-expression");
  const expressionUI = expressionSlot && mountExpressions(expressionSlot, {
    play: expressions.play,
    pauseSpeaking: voice.pauseSpeaking,
    voiceOn: false,
    silenced: false,
    hasBody: true,
    preview: () => {
      const id = panel.profile.appearance?.presetId || panel.profile.avatarId;
      const preset = catalog.presets.find((p) => p.id === id && p.kind === "humanoid") ?? catalog.presets.find((p) => p.kind === "humanoid")!;
      return { preset, appearance: normalizeAppearance(preset.id === id ? (panel.profile.appearance ?? { presetId: id }) : { presetId: preset.id }, catalog) };
    },
    onCustomize: customize,
  });
  life.add(() => expressionUI?.close());
  let debug: any;
  const avatarBuffer = new AvatarPoseBuffer();
  const avatarDisplay = createRemoteAvatarDisplay({scene, buffer:avatarBuffer, targets:renderer.avatars, THREE:(window as any).AFRAME.THREE});
  scene.avatarPerformance = avatarDisplay.stats;
  life.add(() => { avatarDisplay.dispose(); delete scene.avatarPerformance; });
  const realtime = bootstrapRoomRealtime({
    bootstrapData: data,
    visitorSession: visitor,
    ioFactory: (url: string, options: any) => io(url, { ...options, parser: avatarSocketParser }),
    socketUrl: location.origin,
    socketAuth: data.isAdmin ? { csrfToken: socketCsrf } : {},
    profileController: panel,
    consumers: {
      onRoomState: (data: any) => { avatarBuffer.clear(); avatarBuffer.synchronizeClock(data?.serverTime, Date.now()); },
      onConnect: (client: any) => onWallEvent?.("connect", { client }),
      syncRoster: renderer.syncRoster,
      onPacketReceived: () => debug?.recordReceive(),
      initialize(next: any) {
        expressions.init(next, data.roomId, visitor.visitorId);
        voice.init(data.roomId, visitor.visitorId, data.isAdmin, next);
        effects.init(data.roomId, next);
      },
      handleSocketEvent(event: string, payload: any) {
        if (event === 'user_left') avatarBuffer.forget(payload?.userId);
        if (event === "expression") expressions.handleSocketEvent(payload);
        if (event === "voice_admin_toggle") {
          expressionUI?.update({ voiceOn: !!payload?.enabled });
          if (!payload?.enabled) expressions.silence();
        }
        voice.handleSocketEvent(event, payload);
        effects.handleSocketEvent(event, payload);
        onWallEvent?.(event, payload);
      },
    },
  });
  client = realtime.socketClient;
  life.add(realtime.destroy);
  const avatarTransport = createAvatarPoseTransport(client, data.roomId);
  life.add(avatarTransport.dispose);
  life.add(avatarTransport.subscribe(delivery => {
    avatarBuffer.record(delivery.userId, delivery.pose, delivery.generation, delivery.serverTime, Date.now());
  }));
  life.add(client.on('profile_updated', (profile: any) => {
    if (catalog.presets.find(p => p.id === profile.avatarId)?.kind !== 'humanoid') avatarBuffer.forget(profile.userId);
  }));
  let owner: AvatarInstance | undefined, loadingOwner = false, nextOwnerAttempt = 0, previousPosition: Vec3 | undefined;
  let previousFrame = 0, sentAt = 0, sentPose: AvatarPoseV2 | undefined, ownerProfile = '';
  let requestedTeleport = false, outgoingTeleport = false;
  const ownCamera = scene.querySelector('#camera');
  const resetMotion = () => { requestedTeleport = true; };
  ownCamera?.addEventListener('avatar-teleport', resetMotion);
  life.add(() => ownCamera?.removeEventListener('avatar-teleport', resetMotion));
  const ownerAbort = new AbortController();
  life.add(() => { ownerAbort.abort(); owner?.dispose(); });
  const ground = data.roomControlsEnabled && !data.isArMarker && !data.isArCompanion && data.boundary ? { height: data.boundary.min_y } : null;
  const xrInput = mountAvatarXRInput({
    scene,
    camera: ownCamera,
    ground,
    THREE: (window as any).AFRAME.THREE,
    onReset: resetMotion,
  });
  life.add(xrInput.dispose);
  const sceneGaze = createSceneGaze(scene, (window as any).AFRAME.THREE);
  life.add(sceneGaze.dispose);
  function avatarFrame(time: number) {
    const explicitTeleport = requestedTeleport;
    requestedTeleport = false;
    const xrSample = xrInput.sample(performance.now(), explicitTeleport);
    hands.tick(time);
    avatarDisplay.frame(time);
    avatarDisplay.stats.ownerMs = 0;
    const profile = panel.profile,
      preset = catalog.presets.find(
        (p) => p.id === (profile.appearance?.presetId || profile.avatarId),
      );
    expressionUI?.update({ hasBody: preset?.kind === "humanoid" });
    if (preset?.kind !== "humanoid") {
      owner?.dispose();
      owner = undefined;
      previousPosition = undefined;
      sentPose = undefined;
      return;
    }
    if (owner && owner.preset.nativeGaussian !== preset.nativeGaussian) {
      owner.dispose(); owner = undefined; ownerProfile = ''; sentPose = undefined;
    }
    if (!owner) {
      if (!loadingOwner && time >= nextOwnerAttempt) {
        loadingOwner = true;
        createAvatarInstance({
          scene: scene.object3D,
          preset,
          appearance: profile.appearance,
          signal: ownerAbort.signal,
          renderer: scene.renderer, aframeScene: scene,
        })
          .then((instance) => {
            if (life.disposed) {
              instance.dispose();
              return;
            }
            owner = instance;
            instance.root.name = "avatar-owner";
            instance.setDetail("hidden");
          })
          .catch((error) => {
            nextOwnerAttempt = time + 5000;
            if (!ownerAbort.signal.aborted)
              console.warn("Owner avatar motion unavailable:", error);
          })
          .finally(() => {
            loadingOwner = false;
          });
      }
      return;
    }
    const profileKey = JSON.stringify(profile.appearance);
    if (profileKey !== ownerProfile) {
      owner.applyAppearance(profile.appearance || preset.defaultAppearance!);
      ownerProfile = profileKey;
      sentPose = undefined;
    }
    const camera = scene.querySelector("#camera");
    if (!camera?.object3D) return;
    const THREE = (window as any).AFRAME.THREE;
    camera.object3D.updateWorldMatrix(true, false);
    const headPosition = camera.object3D
      .getWorldPosition(new THREE.Vector3())
      .toArray() as Vec3;
    const orientation = camera.object3D
      .getWorldQuaternion(new THREE.Quaternion())
      .toArray() as Quat;
    const delta = previousFrame
      ? Math.min(0.1, Math.max(0.001, (time - previousFrame) / 1000))
      : 0.016;
    const displacement = previousPosition
      ? sub(headPosition, previousPosition)
      : ([0, 0, 0] as Vec3);
    const teleport =
      explicitTeleport || requestedTeleport ||
      !previousPosition ||
      Math.hypot(displacement[0], displacement[2]) > 0.75;
    const velocity = teleport
      ? ([0, 0, 0] as Vec3)
      : mul(displacement, 1 / delta);
    velocity[1] = 0;
    owner.setDetail(xrInput.active ? "full" : "hidden");
    // Skinned head vertices follow bone scale; hiding the bone alone leaves the skin visible.
    owner.root
      .getObjectByName(preset.rigMap.head)
      .scale.setScalar(xrInput.active ? 0.00001 : 1);
    const motionStart = performance.now();
    const pose = updateAvatarMotion(
      owner,
      xrSample ?? {
        version: 2,
        sampleTime: performance.now(),
        root: {
          position: [
            headPosition[0],
            ground?.height ?? headPosition[1] - 1.64,
            headPosition[2],
          ],
          orientation: [0, 0, 0, 1],
        },
        head: { position: headPosition, orientation },
        left: null,
        right: null,
        tracking: { head: true, left: false, right: false },
        locomotion: { velocity, grounded: !!ground, teleport },
      },
      delta,
      ground,
      "full",
      sceneGaze.sample(xrSample?.head ?? { position: headPosition, orientation }, profile.appearance?.gaze, performance.now(), teleport),
      expressions.gesture(),
    );
    avatarDisplay.stats.ownerMs = performance.now() - motionStart;
    outgoingTeleport ||= xrSample?.locomotion.teleport ?? teleport;
    pose.teleport = outgoingTeleport;
    previousPosition = headPosition;
    previousFrame = time;
    requestedTeleport = false;
    const changed = avatarPoseChanged(sentPose, pose);
    if (time - sentAt >= 50 && (changed || time - sentAt >= 1000)) {
      avatarTransport.publish(pose);
      sentAt = time;
      sentPose = pose;
      outgoingTeleport = false;
    }
  }
  const buffer = realtime.poseBuffer;
  const share = mountShare({
    document,
    location,
    roomId: data.roomId,
    navigator,
    qrcode,
    setTimeout: timer,
  });
  life.add(share.destroy);
  if (data.syncDebugEnabled) {
    debug = mountSyncDebug({
      document,
      poseBuffer: buffer,
      socketClient: client,
      now: Date.now,
      setInterval: window.setInterval.bind(window),
      clearInterval: window.clearInterval.bind(window),
    });
    life.add(debug.destroy);
  }
  const loop = createRenderLoop({
    AFRAME: (window as any).AFRAME,
    scene,
    poseBuffer: buffer,
    applyPoses: renderer.applyPoses,
    now: Date.now,
    console,
    onFrame: avatarFrame,
  });
  loop.start();
  life.add(loop.destroy);
  const hands = mountHandTracking({
    document,
    scene,
    socketClient: client,
    shouldPublish: () =>
      !(
        owner &&
        catalog.presets.find((p) => p.id === panel.profile.avatarId)?.kind ===
          "humanoid"
      ),
    transformHand: xrInput.transformHand,
    cameraPose: xrInput.legacyPose,
    roomId: data.roomId,
    setInterval: window.setInterval.bind(window),
    clearInterval: window.clearInterval.bind(window),
    console,
    onHandRaiseDetected: expressions.onHandRaiseDetected,
    posePublisher: publisher,
    now: Date.now,
  });
  life.add(hands.destroy);
  if (data.roomControlsEnabled && data.boundary) {
    const THREE = (window as any).AFRAME.THREE;
    const pose = (entity: any) => {
      if (!entity?.object3D) return;
      const [x, , z] = entity.object3D.getWorldPosition(new THREE.Vector3()).toArray();
      const direction = entity.object3D.getWorldDirection(new THREE.Vector3());
      // An entity looks along its own -Z.
      return { x, z, heading: Math.atan2(-direction.x, direction.z) };
    };
    const map = mountMinimap({
      presets: data.presets,
      boundary: data.boundary,
      getPlan: () => ({
        surfaces: scene.galleryPlan?.surfaces() ?? [],
        objects: scene.galleryPlan?.objects() ?? [],
        people: realtime.state.users().flatMap((user: any) => {
          const place = user.userId !== visitor.visitorId && pose(document.getElementById(`camera-${user.userId}`));
          return place ? [{ ...place, name: user.displayName, color: user.color }] : [];
        }),
        me: pose(ownCamera),
      }),
      onSelect: (id: string) => scene.galleryPlan?.select(id),
      onGo: (x: number, z: number) => {
        ownCamera.setAttribute('position', { x, y: ownCamera.object3D.position.y, z });
        ownCamera.emit('avatar-teleport', {}, false);
      },
      document,
      requestAnimationFrame: window.requestAnimationFrame.bind(window),
      cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
    });
    life.add(map.destroy);
  }
  return {
    visitorId: visitor.visitorId, client, dispose: life.dispose,
    sound(enabled: boolean) {
      soundOn = enabled;
      if (!canHear()) expressions.silence();
    },
  };
}
