import Hls from "hls.js";
import { translate as t, subscribeLocale } from '../app/i18n';
import { createWallRenderer } from "../wall-engine";
import { createLifetime } from "./lifetime";
import { elementPosition, vector } from "./coordinates";
import { floorOutline } from "./floor-plan";
import { animationTime, mediaTime, createServerClock } from "./clocks";
import { registerLocationComponents } from "./location-features.js";
import { mountAR } from "./ar";
import { createViewVisibility, registerRenderScheduler, createQualityController, qualitySettings, selectResidents, imageSizeLimit } from "./render-policy";
import { createArtworkSource, createResourceRegistry } from "./artwork-resources";
import type { ElementDTO, RoomScene, WallDTO } from "../api/types";
import { safeMediaUrl } from "../api/media-url";
export { safeMediaUrl } from "../api/media-url";
type Entity = HTMLElement & {
  object3D?: any;
  getObject3D?: (name: string) => any;
  renderer?: any;
  pause?: () => void;
  exitVR?: () => void;
  components?: any;
  emit?: (event: string, detail?: unknown, bubbles?: boolean) => void;
};
type Services = {
  startRealtime?: (
    scene: Entity,
    data: RoomScene,
    events: (name: string, payload: any) => void,
    signal: AbortSignal,
  ) => Promise<any> | any;
  onSelect?: (id: string) => void;
  onDrag?: (id: string, patch: Record<string, number>) => void;
  onError?: (message: string) => void;
  onReady?: () => void;
  onDesignChange?: (wallId: string, design: any) => void;
  onElementUpdate?: (element: ElementDTO) => void;
  /** Live places of moved objects. When complete, objects not listed are back at their saved place. */
  onMoves?: (moves: { element_id: string; position_x: number; position_y: number }[], complete: boolean) => void;
};
let runtime: Promise<void> | undefined;
export function loadAFrame() {
  if ((window as any).AFRAME?.components?.gaussian_splatting)
    return Promise.resolve();
  if (!runtime)
    runtime = new Promise((resolve, reject) => {
      const splat = () => {
        const script = document.createElement("script");
        script.type = "module";
        script.src = "/vendor/gaussian-splatting.js";
        script.onload = () => resolve();
        script.onerror = () => {
          runtime = undefined;
          reject(Error(t('Gaussian splat 런타임을 불러오지 못했습니다.', 'Could not load the Gaussian splat runtime.')));
        };
        document.head.append(script);
      };
      if ((window as any).AFRAME) {
        splat();
        return;
      }
      const script = document.createElement("script");
      script.src = "/vendor/aframe-1.8.0.min.js";
      script.onload = splat;
      script.onerror = () => {
        runtime = undefined;
        reject(
          Error(
            t('3D 런타임을 불러오지 못했습니다. 새로고침 후 다시 시도하세요.', 'Could not load the 3D runtime. Refresh and try again.'),
          ),
        );
      };
      document.head.append(script);
    });
  return runtime;
}
function entity(tag: string, attrs: Record<string, unknown> = {}) {
  const el = document.createElement(tag) as Entity;
  for (const [key, value] of Object.entries(attrs))
    if (value !== undefined && value !== null)
      el.setAttribute(
        key,
        typeof value === "object"
          ? `${(value as any).x} ${(value as any).y} ${(value as any).z}`
          : String(value),
      );
  return el;
}
export function mountRoom({
  container,
  bootstrap,
  services = {},
}: {
  container: HTMLElement;
  bootstrap: RoomScene;
  services?: Services;
}) {
  const life = createLifetime();
  const abort = new AbortController();
  life.add(() => abort.abort());
  const clock = createServerClock();
  const AFRAME = (window as any).AFRAME;
  if (AFRAME) registerLocationComponents(AFRAME);
  const ownsRenderLoop = !!AFRAME?.registerComponent;
  if (ownsRenderLoop) registerRenderScheduler(AFRAME);
  const scene = entity("a-scene", {
    embedded: "",
    renderer: "colorManagement: true; antialias: true",
    background: "color: #1a2028",
    "xr-mode-ui": "enabled: false",
    webxr: "referenceSpaceType: local-floor; requiredFeatures: local-floor; optionalFeatures: bounded-floor, hand-tracking",
    cursor: bootstrap.displayOnly ? undefined : "rayOrigin: mouse",
    raycaster: bootstrap.displayOnly ? undefined : "objects: .artwork-source, .artwork-pick-target, .wall-surface, .wall-occluder; interval: 50",
  });
  const updateSceneLabel = () => scene.setAttribute('aria-label', bootstrap.room?.name || t('3D 전시 공간', '3D exhibition space'));
  updateSceneLabel();
  life.add(subscribeLocale(updateSceneLabel));
  let refreshPicking = true;
  const pickTargetsChanged = () => { refreshPicking = true; };
  scene.addEventListener("artwork-pick-target-changed", pickTargetsChanged);
  life.add(() => scene.removeEventListener("artwork-pick-target-changed", pickTargetsChanged));
  if (bootstrap.isArMarker) {
    scene.setAttribute(
      "arjs",
      "sourceType: webcam; debugUIEnabled: false; cameraParametersUrl: /vendor/arjs/camera_para.dat",
    );
    scene.setAttribute(
      "renderer",
      "colorManagement: true; antialias: true; alpha: true",
    );
    scene.removeAttribute("background");
  }
  const assets = entity("a-assets", { timeout: 10000 });
  scene.append(assets);
  scene.append(
    entity("a-entity", {
      // Match A-Frame 1.6's legacy ambient irradiance after its PI factor was removed.
      light: `type: ambient; color: #ffffff; intensity: ${1.5 * Math.PI}`,
    }),
  );
  const camera = entity("a-camera", {
    id: "camera",
    position: bootstrap.spawn_preset?.position || "0 1.6 5",
    rotation: bootstrap.spawn_preset?.rotation || "0 0 0",
    fov: bootstrap.displayOnly ? 60 : undefined,
    "wasd-controls": bootstrap.displayOnly ? "enabled: false" : "acceleration: 18",
    "look-controls": bootstrap.displayOnly ? "enabled: false" : `pointerLockEnabled: false; touchEnabled: ${!!(bootstrap.isArMarker || bootstrap.isArCompanion)}`,
  });
  if (bootstrap.boundary && !bootstrap.isArCompanion && !bootstrap.isArMarker && !bootstrap.displayOnly)
    camera.setAttribute(
      "boundary-clamp",
      `minX:${bootstrap.boundary.min_x};maxX:${bootstrap.boundary.max_x};minY:${bootstrap.boundary.min_y};maxY:${bootstrap.boundary.max_y};minZ:${bootstrap.boundary.min_z};maxZ:${bootstrap.boundary.max_z}`,
    );
  const xrOrigin = entity('a-entity', { id: 'avatar-xr-origin' });
  xrOrigin.append(camera);
  scene.append(xrOrigin);
  const elementNodes = new Map<
      string,
      { node: Entity; wall: WallDTO; data: ElementDTO; source?: ReturnType<typeof createArtworkSource>; lastVisible: number; imageLimit?: number }
    >(),
    walls = new Map<
      string,
      {
        node: Entity;
        renderer?: ReturnType<typeof createWallRenderer>;
        texture?: any;
        binding: any;
        playback?: any;
        pointer?: any;
        dispose: () => void;
      }
    >();
  let realtime: any;
  let frame = 0;
  const view = AFRAME?.THREE?.Matrix4 ? createViewVisibility(AFRAME.THREE, scene) : undefined;
  const quality = createQualityController();
  let appliedQuality = "", lastWallWidth = 1024;
  let fixedQuality: number | null = null;
  const mobile = window.matchMedia?.("(pointer: coarse)")?.matches && window.innerWidth < 1100;
  const performanceState = { level: 0, wallsRendered: 0, wallsSkipped: 0, residentArtworks: 0, settings: qualitySettings({ mobile: !!mobile, xr: false, dpr: window.devicePixelRatio }, 0),
    setFixedQuality(level: number | null) { fixedQuality = level === null ? null : Math.max(0, Math.min(2, Math.round(level))); } };
  (scene as any).galleryPerformance = performanceState;
  const resourceRegistry = AFRAME?.THREE?.Texture && AFRAME?.THREE?.Mesh ? createResourceRegistry(scene, AFRAME.THREE) : undefined;
  life.add(() => resourceRegistry?.dispose());
  let pinnedSelection: string | null = null, lastResidency = -Infinity;
  let lastPointer = 0;
  let sequence = 0;
  const structures = new Map<
    string,
    { wall: WallDTO; node: Entity; base: ReturnType<typeof createLifetime> }
  >();
  life.add(() => {
    for (const wall of walls.values()) wall.dispose();
    for (const structure of structures.values()) structure.base.dispose();
  });
  const media = new Set<HTMLMediaElement>();
  let locallyMuted = true;
  const addVideo = (url: string, owner = life) => {
    const video = document.createElement("video");
    video.crossOrigin = "anonymous";
    video.muted = locallyMuted;
    video.loop = true;
    video.playsInline = true;
    video.preload = "auto";
    video.id = `media-${crypto.randomUUID()}`;
    assets.append(video);
    media.add(video);
    owner.add(() => {
      media.delete(video);
      video.pause();
      video.removeAttribute("src");
      video.load();
      video.remove();
    });
    if (
      /\.m3u8(?:\?|$)/i.test(url) &&
      !video.canPlayType("application/vnd.apple.mpegurl") &&
      Hls.isSupported()
    ) {
      const hls = new Hls();
      hls.loadSource(url);
      hls.attachMedia(video);
      owner.add(() => hls.destroy());
    } else video.src = url;
    video.play().catch(() => {});
    return video;
  };
  function bindDesign(wall: WallDTO, node: Entity) {
    const binding = wall.design;
    if (!binding?.config) return;
    walls.get(wall.id)?.dispose();
    walls.delete(wall.id);
    structures.get(wall.id)?.base.dispose();
    const wallLife = createLifetime();
    const canvas = document.createElement("canvas");
    canvas.width = performanceState.settings.wallWidth;
    canvas.height = Math.max(
      128,
      Math.round((canvas.width * wall.height) / wall.width),
    );
    canvas.id = `design-${wall.id}`;
    assets.append(canvas);
    wallLife.add(() => canvas.remove());
    let renderer;
    try {
      renderer = createWallRenderer({
        canvas,
        config: binding.config,
        assetResolver: (id: string) =>
          `/api/v1/wall-assets/${encodeURIComponent(id)}/content`,
        onError: (error) => services.onError?.(error.message),
      });
      renderer.resize(canvas.width, canvas.height);
      renderer.setMuted(locallyMuted);
    } catch (error) {
      wallLife.dispose();
      services.onError?.((error as Error).message);
      return;
    }
    const surface = entity("a-plane", {
      width: wall.width,
      height: wall.height,
      position: `0 0 ${wall.depth / 2 + 0.004}`,
      class: "wall-surface",
      material: "shader: flat; side: double",
      "data-wall-id": wall.id,
    });
    // Asset selectors resolve against document, so wait until an initially
    // detached scene has connected before binding its design canvas.
    const bindTexture = () =>
      surface.setAttribute(
        "material",
        `shader: flat; side: double; src: #${canvas.id}`,
      );
    // Browsers fill an sRGB texture from a canvas about 20x slower than a plain one
    // (10 ms against 0.5 ms), so upload it raw and decode the colour in the shader.
    surface.addEventListener("materialtextureloaded", () => {
      const material = (surface as any).getObject3D("mesh")?.material;
      if (!material?.map || material.map.colorSpace === "") return;
      material.map.colorSpace = "";
      material.map.dispose();
      material.map.needsUpdate = true;
      material.defines = { ...material.defines, DECODE_VIDEO_TEXTURE: "" };
      material.needsUpdate = true;
    });
    surface.addEventListener("loaded", bindTexture, { once: true });
    node.append(surface);
    if ((surface as any).hasLoaded) bindTexture();
    wallLife.add(() => surface.removeEventListener("loaded", bindTexture));
    wallLife.add(() => surface.remove());
    wallLife.add(() => renderer.dispose());
    walls.set(wall.id, {
      node: surface,
      renderer,
      binding,
      playback: binding.playback,
      dispose: wallLife.dispose,
    });
    const move = (event: any) => {
      const uv = event.detail?.intersection?.uv;
      if (!uv || Date.now() - lastPointer < 50) return;
      lastPointer = Date.now();
      realtime?.client.emit("wall.interaction", {
        wall_id: wall.id,
        binding_revision: walls.get(wall.id)?.binding.revision,
        client_seq: ++sequence,
        kind: "move",
        uv: { u: uv.x, v: uv.y },
      });
    };
    surface.addEventListener("mousemove", move);
    surface.addEventListener("mouseenter", move);
    const leave = () =>
      realtime?.client.emit("wall.interaction", {
        wall_id: wall.id,
        binding_revision: walls.get(wall.id)?.binding.revision,
        client_seq: ++sequence,
        kind: "leave",
      });
    surface.addEventListener("mouseleave", leave);
    wallLife.add(() => {
      surface.removeEventListener("mousemove", move);
      surface.removeEventListener("mouseenter", move);
      surface.removeEventListener("mouseleave", leave);
    });
  }
  function legacyBackground(wall: WallDTO, node: Entity) {
    const base = createLifetime();
    structures.set(wall.id, { wall, node, base });
    if (safeMediaUrl(wall.video_url)) {
      const video = addVideo(safeMediaUrl(wall.video_url), base);
      const surface = entity("a-video", {
        src: `#${video.id}`,
        width: wall.width,
        height: wall.height,
        position: `0 0 ${wall.depth / 2 + 0.005}`,
      });
      node.append(surface);
      base.add(() => surface.remove());
    } else if (safeMediaUrl(wall.image_url)) {
      const surface = entity("a-image", {
        src: safeMediaUrl(wall.image_url),
        width: wall.width,
        height: wall.height,
        position: `0 0 ${wall.depth / 2 + 0.005}`,
      });
      node.append(surface);
      base.add(() => surface.remove());
    }
  }
  for (const wall of bootstrap.walls || []) {
    const node = entity("a-entity", {
      position: wall.position,
      rotation: wall.rotation,
      "data-wall-id": wall.id,
    });
    scene.append(node);
    node.append(
      entity("a-box", {
        class: "wall-occluder",
        width: wall.width,
        height: wall.height,
        depth: wall.depth,
        color: wall.color || "#e1e0dc",
      }),
    );
    if (wall.design?.config) {
      structures.set(wall.id, { wall, node, base: createLifetime() });
      bindDesign(wall, node);
    } else legacyBackground(wall, node);
    for (const element of wall.elements || []) {
      const root = entity("a-entity", {
        "data-element-id": element.id,
        "data-element-type": element.wall_element_type,
        "data-category": element.category || "artwork",
        class: element.movement === "movable" ? "artwork movable-object" : "artwork",
        position: elementPosition(element, wall),
        rotation: `${element.rotation_x || 0} ${element.rotation_y || 0} ${element.rotation_z || 0}`,
        scale: `${element.scale_x ?? 1} ${element.scale_y ?? 1} ${element.scale_z ?? 1}`,
      });
      const updateArtworkLabel = () => root.setAttribute('title', (elementNodes.get(element.id)?.data ?? element).name || t('작품', 'Artwork'));
      updateArtworkLabel();
      life.add(subscribeLocale(updateArtworkLabel));
      const source = resourceRegistry && ["image", "gltf", "gaussian_splat"].includes(element.wall_element_type)
        ? createArtworkSource({ root, data: element, AFRAME, resources: resourceRegistry, onError: services.onError, maxImageSize: performanceState.settings.maxImageSize })
        : undefined;
      if (source) { /* Stable artwork root owns its lazily resident source. */ }
      else if (element.wall_element_type === "image")
        root.append(
          entity("a-image", {
            src: safeMediaUrl(element.image_url),
            width: element.width || 1,
            height: element.height || 1,
            material: "side: double",
            class: "artwork-source",
          }),
        );
      else if (element.wall_element_type === "gltf")
        root.append(
          entity("a-entity", {
            "gltf-model": safeMediaUrl(element.gltf_url),
            rotation: element.default_rotation || "0 0 0",
            class: "gltf-source artwork-source",
          }),
        );
      else if (element.wall_element_type === "gaussian_splat") {
        if (AFRAME?.components?.gaussian_splatting) {
          let cutout = "";
          if (element.cutout_scale) {
            const box = entity("a-box", {
              id: `cutout-${element.id}`,
              visible: false,
              scale: element.cutout_scale,
              position: element.cutout_position || "0 0 0",
            });
            root.append(box);
            cutout = `; cutoutEntity: #cutout-${element.id}`;
          }
          root.setAttribute(
            "gaussian_splatting",
            `src: ${safeMediaUrl(element.splat_url)}${cutout}`,
          );
          const error = (event: any) =>
            services.onError?.(`Gaussian splat: ${event.detail.message}`);
          root.addEventListener("splat-error", error);
          life.add(() => root.removeEventListener("splat-error", error));
        } else
          services.onError?.(
            t('Gaussian splat 렌더러를 불러오지 못했습니다. 작품 원본 링크에서 확인하세요.', 'Could not load the Gaussian splat renderer. Open the original artwork link.'),
          );
      } else
        root.append(
          entity("a-plane", {
            width: element.width || 1.5,
            height: element.height || 1,
            color: "#18576d",
            material: "side: double",
            class: "artwork-source",
          }),
        );
      const select = () => { if (bootstrap.displayOnly || dragMoved || (root.dataset.category === "structure" && !bootstrap.isAdmin)) return; pinnedSelection = element.id; lastResidency = -Infinity; services.onSelect?.(element.id); };
      root.addEventListener("click", select);
      const down = (event: any) => {
        const entry = elementNodes.get(element.id), point = event.detail?.intersection?.point;
        const shared = entry?.data.movement === "movable";
        dragMoved = false;
        if (bootstrap.displayOnly || dragging || !(bootstrap.isAdmin || shared) || !point || !AFRAME) return;
        if (!shared) { services.onSelect?.(element.id); pinnedSelection = element.id; lastResidency = -Infinity; }
        const surface = (root.parentElement as Entity).object3D;
        const normal = new AFRAME.THREE.Vector3(0, 0, 1).applyQuaternion(surface.getWorldQuaternion(new AFRAME.THREE.Quaternion()));
        const local = surface.worldToLocal(point.clone());
        dragging = element.id;
        // Slide parallel to the wall or floor at the height that was grabbed, so the object does not jump.
        grab = {
          plane: new AFRAME.THREE.Plane().setFromNormalAndCoplanarPoint(normal, point),
          x: local.x - root.object3D.position.x, y: local.y - root.object3D.position.y,
        };
        const cursor = event.detail.cursorEl;
        controller = cursor && cursor !== scene ? cursor : undefined;
        controller?.addEventListener("mouseup", mouseUp, { once: true });
        camera.setAttribute("look-controls", "enabled: false");
      };
      root.addEventListener("mousedown", down);
      life.add(() => {
        root.removeEventListener("click", select);
        root.removeEventListener("mousedown", down);
      });
      node.append(root);
      elementNodes.set(element.id, { node: root, wall, data: element, source, lastVisible: -Infinity });
    }
  }
  let dragging: string | undefined, dragMoved = false, controller: Entity | undefined;
  let grab: { plane: any; x: number; y: number } | undefined;
  let unsentMove: any, moveSentAt = 0;
  function sendMove() {
    if (unsentMove) realtime?.client.emit("object.move", unsentMove);
    unsentMove = undefined; moveSentAt = Date.now();
  }
  function dragTo(ray: any) {
    const entry = elementNodes.get(dragging!);
    const surface = (entry?.node.parentElement as Entity | undefined)?.object3D;
    const shared = entry?.data.movement === "movable";
    if (!entry || !surface || !grab || !(bootstrap.isAdmin || shared)) return;
    const point = ray.intersectPlane(grab.plane, new AFRAME.THREE.Vector3());
    if (!point) return;
    surface.worldToLocal(point);
    const inside = (value: number, size: number) => Math.max(-size / 2, Math.min(size / 2, value));
    const patch = {
      position_x: inside(point.x - grab.x, entry.wall.width),
      position_y: inside(point.y - grab.y, entry.wall.height),
    };
    // A click that trembles a few millimetres is still a click.
    if (!dragMoved && Math.hypot(patch.position_x - (entry.data.position_x || 0), patch.position_y - (entry.data.position_y || 0)) < 0.02) return;
    if (patch.position_x === entry.data.position_x && patch.position_y === entry.data.position_y) return;
    dragMoved = true;
    entry.data = { ...entry.data, ...patch };
    entry.node.setAttribute("position", Object.values(elementPosition(entry.data, entry.wall)).join(" "));
    if (!shared) { services.onDrag?.(dragging!, patch); return; }
    services.onMoves?.([{ element_id: dragging!, ...patch }], false);
    unsentMove = { room_id: bootstrap.roomId, element_id: dragging, ...patch };
    if (Date.now() - moveSentAt >= 50) sendMove();
  }
  const raycaster = AFRAME ? new AFRAME.THREE.Raycaster() : undefined;
  let moving = [0, 0];
  const moveTimer = window.setInterval(() => {
    if (life.disposed || (!moving[0] && !moving[1])) return;
    const p = camera.object3D?.position,
      r = camera.object3D?.rotation;
    if (!p || !r) return;
    const speed = 0.06;
    p.x += (-Math.sin(r.y) * moving[0] + Math.cos(r.y) * moving[1]) * speed;
    p.z += (-Math.cos(r.y) * moving[0] - Math.sin(r.y) * moving[1]) * speed;
  }, 33);
  life.add(() => clearInterval(moveTimer));
  function mouseMove(event: PointerEvent) {
    if (bootstrap.displayOnly) return;
    if (!raycaster || (scene as any).camera === undefined) return;
    const rect = (scene as any).canvas?.getBoundingClientRect();
    if (!rect) return;
    raycaster.setFromCamera(
      new AFRAME.THREE.Vector2(
        (2 * (event.clientX - rect.left)) / rect.width - 1,
        1 - (2 * (event.clientY - rect.top)) / rect.height,
      ),
      (scene as any).camera,
    );
    if (dragging) {
      if (!controller) dragTo(raycaster.ray);
      return;
    }
    if (Date.now() - lastPointer < 50) return;
    const candidates = new Map<any, string | undefined>();
    for (const [id, structure] of structures) {
      const surface = walls.get(id)?.node;
      // Ordinary wall bodies also occlude interactive surfaces behind them.
      for (const node of [surface, structure.node.querySelector('a-box') as Entity | null]) {
        const mesh = node?.getObject3D?.('mesh');
        if (!mesh) continue;
        let visible = true;
        for (let parent = mesh; parent; parent = parent.parent)
          if (parent.visible === false) { visible = false; break; }
        if (visible) candidates.set(mesh, node === surface ? id : undefined);
      }
    }
    const hit = raycaster.intersectObjects([...candidates.keys()], false)[0];
    const id = hit && candidates.get(hit.object), wall = id && walls.get(id);
    if (!wall || !hit.uv || wall.binding.config.state?.interactive === false) return;
    lastPointer = Date.now();
    realtime?.client.emit("wall.interaction", {
      wall_id: id, binding_revision: wall.binding.revision,
      client_seq: ++sequence, kind: "move", uv: { u: hit.uv.x, v: hit.uv.y },
    });
  }
  function mouseUp() {
    sendMove();
    controller?.removeEventListener("mouseup", mouseUp);
    dragging = grab = controller = undefined;
    if (!bootstrap.isArMarker && !bootstrap.isArCompanion && !bootstrap.displayOnly)
      camera.setAttribute("look-controls", "enabled: true");
  }
  // A-Frame's touch handler uses touches[0], which can belong to the joystick.
  let lookPointer: { id: number; x: number } | undefined;
  const canTouchLook = () => !bootstrap.isArMarker && !bootstrap.isArCompanion &&
    !(scene as any).is?.("vr-mode") && !(scene as any).is?.("ar-mode") &&
    camera.components?.["look-controls"]?.data.enabled;
  const touchLookStart = (event: PointerEvent) => {
    if (event.pointerType !== "touch" || event.target !== (scene as any).canvas ||
        lookPointer || !canTouchLook()) return;
    lookPointer = { id: event.pointerId, x: event.clientX };
  };
  const touchLookMove = (event: PointerEvent) => {
    if (event.pointerId !== lookPointer?.id) return;
    if (!canTouchLook()) { lookPointer = undefined; return; }
    const look = camera.components["look-controls"];
    const width = (scene as any).canvas.clientWidth || 1;
    const direction = look.data.reverseTouchDrag ? -1 : 1;
    look.yawObject.rotation.y += Math.PI * (event.clientX - lookPointer.x) / width * direction;
    lookPointer.x = event.clientX;
  };
  const touchLookEnd = (event: PointerEvent) => {
    if (event.pointerId === lookPointer?.id) lookPointer = undefined;
  };
  const resetTouchLook = () => { lookPointer = undefined; };
  scene.addEventListener("pointerdown", touchLookStart);
  window.addEventListener("pointermove", touchLookMove);
  window.addEventListener("pointerup", touchLookEnd);
  window.addEventListener("pointercancel", touchLookEnd);
  window.addEventListener("blur", resetTouchLook);
  life.add(() => {
    scene.removeEventListener("pointerdown", touchLookStart);
    window.removeEventListener("pointermove", touchLookMove);
    window.removeEventListener("pointerup", touchLookEnd);
    window.removeEventListener("pointercancel", touchLookEnd);
    window.removeEventListener("blur", resetTouchLook);
  });
  scene.addEventListener("pointermove", mouseMove);
  const movementFocus = (event: Event) => {
    // A-Frame captures WASD only on body; a native canvas click focuses #main-content.
    if (!bootstrap.roomControlsEnabled || !(event.target instanceof HTMLCanvasElement)) return;
    const active = document.activeElement;
    if (active instanceof HTMLElement && active !== document.body && active.contains(scene)) active.blur();
  };
  scene.addEventListener('pointerup', movementFocus);
  life.add(() => scene.removeEventListener('pointerup', movementFocus));
  const resumeKeyboardMovement = (event: KeyboardEvent) => {
    if (!bootstrap.roomControlsEnabled || event.defaultPrevented || event.isComposing ||
        event.ctrlKey || event.altKey || event.metaKey || !/^Key[WASD]$/.test(event.code) ||
        document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')) return;
    const active = document.activeElement;
    // A-Frame only accepts body focus. Resume after controls without taking focus from editors.
    if (active instanceof HTMLElement && !active.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])') &&
        (active.matches('button, a, summary, canvas, [role="button"]') || active.contains(scene))) active.blur();
  };
  window.addEventListener('keydown', resumeKeyboardMovement, true);
  life.add(() => window.removeEventListener('keydown', resumeKeyboardMovement, true));
  window.addEventListener("pointerup", mouseUp);
  window.addEventListener("blur", mouseUp);
  window.addEventListener("pointercancel", mouseUp);
  scene.addEventListener("exit-vr", mouseUp);
  life.add(() => {
    window.removeEventListener("pointercancel", mouseUp);
    scene.removeEventListener("exit-vr", mouseUp);
    scene.removeEventListener("pointermove", mouseMove);
    window.removeEventListener("pointerup", mouseUp);
    window.removeEventListener("blur", mouseUp);
  });
  container.append(scene);
  const fitDisplay = () => {
    const wall = bootstrap.walls[0];
    if (!bootstrap.displayOnly || !wall) return;
    const rect = container.getBoundingClientRect();
    const aspect = (rect.width || window.innerWidth) / (rect.height || window.innerHeight);
    const distance = Math.max(wall.height / 2, wall.width / (2 * aspect)) / Math.tan(Math.PI / 6) / .98 + wall.depth / 2;
    camera.setAttribute("position", `0 0 ${distance}`);
    camera.object3D?.position.set(0, 0, distance);
    const lens = (scene as any).camera;
    if (lens) { lens.fov = 60; lens.aspect = aspect; lens.updateProjectionMatrix(); }
  };
  if (bootstrap.displayOnly) {
    fitDisplay();
    scene.addEventListener("loaded", fitDisplay);
    window.addEventListener("resize", fitDisplay);
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(fitDisplay);
    observer?.observe(container);
    life.add(() => {
      observer?.disconnect();
      scene.removeEventListener("loaded", fitDisplay);
      window.removeEventListener("resize", fitDisplay);
    });
  }
  let started = false;
  let sampledClock = false;
  const syncClock = (client: any = realtime?.client) => {
    const sent = Date.now();
    client?.request?.("wall.clock", {}, (response: any) => {
      if (life.disposed || !Number.isFinite(response?.server_time_ms)) return;
      clock.observe(response.server_time_ms, (sent + Date.now()) / 2);
      sampledClock = true;
    });
  };
  const clockTimer = window.setInterval(() => syncClock(), 30000);
  life.add(() => clearInterval(clockTimer));
  function applyDesign(design: any) {
    const structure = structures.get(design.wall_id);
    if (!structure || !design.config) return;
    const current = walls.get(design.wall_id);
    if (current && current.binding.revision > design.revision) return;
    if (current) {
      current.binding = design;
      current.playback = design.playback;
      current.renderer?.setConfig(design.config);
    } else bindDesign({ ...structure.wall, design }, structure.node);
    services.onDesignChange?.(design.wall_id, design);
  }
  function removeDesign(id: string, revision: number) {
    const current = walls.get(id),
      structure = structures.get(id);
    if (!current || !structure || revision < current.binding.revision) return;
    current.dispose();
    walls.delete(id);
    legacyBackground(structure.wall, structure.node);
    services.onDesignChange?.(id, null);
  }
  const events = (name: string, payload: any) => {
    if (name === "connect") {
      syncClock(payload.client);
      return;
    }
    if (!sampledClock && payload?.server_time_ms)
      clock.observe(payload.server_time_ms);
    if (name === "wall.snapshot") {
      const active = new Set<string>();
      for (const snapshot of payload.walls || []) {
        if (!snapshot.design) continue;
        active.add(snapshot.design.wall_id);
        applyDesign(snapshot.design);
        if (snapshot.interaction)
          events("wall.interaction_state", snapshot.interaction);
      }
      for (const [id, current] of walls)
        if (!active.has(id)) removeDesign(id, current.binding.revision);
      return;
    }
    if (name === "wall.design_applied") {
      applyDesign(payload);
      return;
    }
    if (name === "wall.design_removed") {
      removeDesign(payload.wall_id, payload.revision);
      return;
    }
    if (name === "element.updated") {
      if (payload?.element?.id) services.onElementUpdate?.(payload.element);
      return;
    }
    if (name === "object.moved" || name === "objects.state") {
      const complete = name === "objects.state";
      const moves = (complete ? payload?.moves || [] : [payload]).filter((move: any) => move.element_id !== dragging);
      services.onMoves?.(moves, complete);
      return;
    }
    const wall = walls.get(payload?.wall_id);
    if (!wall) return;
    if (
      payload.binding_revision &&
      payload.binding_revision !== wall.binding.revision &&
      name !== "wall.design_applied"
    )
      return;
    if (name === "wall.interaction_state") {
      if (
        wall.pointer?.runtime_id === payload.runtime_id &&
        wall.pointer.sequence >= payload.sequence
      )
        return;
      wall.pointer = payload;
      wall.renderer?.setInteraction(payload.pointer);
    }
    if (
      name === "wall.playback_state" &&
      (!wall.playback || payload.revision >= wall.playback.revision)
    )
      wall.playback = payload;
  };
  async function ready() {
    if (started || life.disposed) return;
    started = true;
    services.onReady?.();
    if (bootstrap.isArMarker || bootstrap.isArCompanion) {
      const ar = mountAR({
        scene,
        roomId: bootstrap.roomId,
        marker: bootstrap.isArMarker,
        onStatus: services.onError,
      });
      life.add(ar.dispose);
    }
    try {
      const pending = await services.startRealtime?.(
        scene,
        bootstrap,
        events,
        abort.signal,
      );
      if (life.disposed) {
        pending?.dispose();
        return;
      }
      realtime = pending;
      realtime?.sound?.(!locallyMuted);
      life.add(() => pending?.dispose());
    } catch (error) {
      if (!life.disposed) services.onError?.((error as Error).message);
    }
  }
  scene.addEventListener("loaded", ready);
  life.add(() => scene.removeEventListener("loaded", ready));
  function updateResidency(time: number) {
    if (!resourceRegistry || time - lastResidency < 250) return;
    lastResidency = time;
    (scene as any).object3D?.updateMatrixWorld(true);
    const candidates = [];
    for (const [id, entry] of elementNodes) {
      if (!entry.source) continue;
      const measured = view?.measure(entry.source.bounds) || { visible: true, near: true, distance: 0, pixels: Infinity };
      const pinned = id === pinnedSelection || id === dragging;
      const visible = measured.visible && measured.pixels >= (entry.source.resident ? 4 : 8);
      if (visible || pinned) entry.lastVisible = time;
      if (entry.data.wall_element_type === "image") {
        entry.imageLimit = imageSizeLimit(measured.pixels, performanceState.settings.maxImageSize, entry.imageLimit, pinned);
      }
      candidates.push({ id, visible, pinned, near: measured.near && measured.pixels >= 4, distance: measured.distance, lastVisible: entry.lastVisible, resident: entry.source.resident });
    }
    const wanted = selectResidents(candidates, time, performanceState.settings.prefetch);
    performanceState.residentArtworks = 0;
    for (const [id, entry] of elementNodes) {
      if (!entry.source) continue;
      entry.source.setQuality({ maxImageSize: entry.imageLimit || performanceState.settings.maxImageSize });
      entry.source.setResident(wanted.has(id));
      const resident = String(entry.source.resident);
      if (entry.node.dataset.resident !== resident) {
        entry.node.classList.toggle("resident-artwork", entry.source.resident);
        entry.node.dataset.resident = resident;
      }
      if (entry.source.resident) performanceState.residentArtworks++;
    }
  }
  function render(time = performance.now(), delta = 16) {
    if (life.disposed) return;
    view?.update();
    const pointer = controller?.components?.raycaster;
    if (dragging && pointer) {
      // Its own ray is refreshed only every few frames; read the hand's current pose instead.
      pointer.updateOriginDirection();
      dragTo(pointer.raycaster.ray);
    }
    const xr = !!scene.renderer?.xr?.isPresenting;
    const target = 1000 / (xr ? scene.renderer.xr.getSession?.()?.frameRate || 72 : 60);
    const level = fixedQuality ?? quality.sample(time, delta, target, document.visibilityState !== "hidden");
    const settings = qualitySettings({ mobile: !!mobile, xr, dpr: window.devicePixelRatio }, level);
    const qualityKey = `${xr}/${level}/${settings.pixelRatio}`;
    if (scene.renderer && qualityKey !== appliedQuality) {
      appliedQuality = qualityKey;
      if (!xr) scene.renderer.setPixelRatio(settings.pixelRatio);
      else scene.renderer.xr.setFoveation?.([0, 0.4, 0.7][level]);
      scene.components?.["gaussian-splatting-system"]?.setBudget?.(settings.splatBudget);
      if (lastWallWidth !== settings.wallWidth) {
        lastWallWidth = settings.wallWidth;
        for (const wall of walls.values()) {
          const image = wall.node.getObject3D?.("mesh")?.material?.map?.image;
          const ratio = image?.width && image?.height ? image.height / image.width : 9 / 16;
          wall.renderer?.resize(settings.wallWidth, Math.max(1, Math.round(settings.wallWidth * ratio)));
          // GPU storage has a fixed size: without this, a smaller canvas is drawn over the old image.
          wall.node.getObject3D?.("mesh")?.material?.map?.dispose?.();
        }
      }
    }
    performanceState.level = level; performanceState.settings = settings;
    updateResidency(time);
    if (refreshPicking) {
      scene.components?.raycaster?.refreshObjects?.();
      refreshPicking = false;
    }
    performanceState.wallsRendered = performanceState.wallsSkipped = 0;
    for (const wall of walls.values()) {
      const epoch = wall.binding.animation_epoch_ms || 0;
      const now = clock.now();
      const playback = wall.playback ? mediaTime(wall.playback, now) : { positionSeconds: animationTime(wall.binding.config, epoch, now), playing: !wall.binding.config.state?.paused, rate: wall.binding.config.state?.speed ?? 1 };
      wall.renderer?.syncPlayback?.(playback);
      const mesh = wall.node.getObject3D?.("mesh");
      if (document.visibilityState === "hidden" || (view && !view.intersects(mesh))) {
        performanceState.wallsSkipped++; continue;
      }
      const changed = wall.renderer?.render(
        animationTime(wall.binding.config, epoch, now),
        playback,
      );
      const texture = mesh?.material?.map;
      if (texture && changed !== false) texture.needsUpdate = true;
      if (changed !== false) performanceState.wallsRendered++;
      else performanceState.wallsSkipped++;
    }
    if (!ownsRenderLoop) frame = requestAnimationFrame(render);
  }
  if (ownsRenderLoop) {
    (scene as any).galleryRenderWork = render;
    scene.setAttribute("gallery-render-work", "");
    life.add(() => { delete (scene as any).galleryRenderWork; scene.removeAttribute("gallery-render-work"); });
  } else if (typeof requestAnimationFrame === "function")
    frame = requestAnimationFrame(render);
  life.add(() => cancelAnimationFrame(frame));
  life.add(() => {
    for (const entry of elementNodes.values()) entry.source?.dispose();
    resourceRegistry?.dispose();
    for (const video of media) {
      video.pause();
      video.removeAttribute("src");
      video.load();
      video.remove();
    }
    scene.pause?.();
    scene.renderer?.xr?.getSession?.()?.end?.();
    scene.renderer?.dispose?.();
    scene.renderer?.forceContextLoss?.();
    scene.remove();
  });
  // The floor plan reads the live scene, so moved objects need no second bookkeeping.
  const shortName = (name = "") => {
    const prefix = `${bootstrap.room?.name || ""} `;
    const short = name.startsWith(prefix) ? name.slice(prefix.length) : name;
    return short.charAt(0).toUpperCase() + short.slice(1);
  };
  const box = (width: number, height: number, depth: number) => ({
    min: { x: -width / 2, y: -height / 2, z: -depth / 2 }, max: { x: width / 2, y: height / 2, z: depth / 2 },
  });
  (scene as any).galleryPlan = {
    surfaces: () => [...structures.values()].flatMap(({ wall, node }) => node.object3D ? [{
      id: wall.id, name: shortName(wall.name), flat: Math.abs(node.object3D.matrixWorld.elements[9]) > 0.7,
      outline: floorOutline(box(wall.width, wall.height, wall.depth), node.object3D.matrixWorld.elements),
    }] : []),
    objects: () => [...elementNodes].flatMap(([id, { node, data, source }]) => node.object3D ? [{
      id, name: shortName(data.name), movement: data.movement || "fixed", category: data.category || "artwork", selected: id === pinnedSelection,
      outline: floorOutline(source?.localBounds || box(data.width || 0.3, data.height || 0.3, 0.02), node.object3D.matrixWorld.elements),
    }] : []),
    select: (id: string) => services.onSelect?.(id),
  };
  life.add(() => { delete (scene as any).galleryPlan; });
  return {
    scene,
    select(id: string | null) { pinnedSelection = id; lastResidency = -Infinity; },
    /** The current view as a JPEG, cropped to the shape of an exhibition card. */
    capture(): Promise<Blob | null> {
      const source = (scene as any).canvas as HTMLCanvasElement | undefined;
      if (!scene.renderer || !source) return Promise.resolve(null);
      // The drawing buffer is only readable in the same task that rendered it.
      scene.renderer.render(scene.object3D, (scene as any).camera);
      const card = document.createElement("canvas");
      card.width = 960;
      card.height = 600;
      const scale = Math.max(card.width / source.width, card.height / source.height);
      const width = source.width * scale, height = source.height * scale;
      card.getContext("2d")!.drawImage(source, (card.width - width) / 2, (card.height - height) / 2, width, height);
      return new Promise((resolve) => card.toBlob(resolve, "image/jpeg", 0.85));
    },
    getCameraPose() {
      const position =
        camera.object3D?.position || vector(camera.getAttribute("position"));
      const rotation = camera.object3D?.rotation
        ? {
            x: (camera.object3D.rotation.x * 180) / Math.PI,
            y: (camera.object3D.rotation.y * 180) / Math.PI,
            z: (camera.object3D.rotation.z * 180) / Math.PI,
          }
        : vector(camera.getAttribute("rotation"));
      return {
        position_x: position.x,
        position_y: position.y,
        position_z: position.z,
        rotation_x: rotation.x,
        rotation_y: rotation.y,
        rotation_z: rotation.z,
      };
    },
    getYouTubeClock(wallId: string, layerId: string) {
      const layer = walls
        .get(wallId)
        ?.renderer?.getYouTubeLayers()
        .find((layer) => layer.id === layerId);
      return layer ? { ...layer.playback, layer } : undefined;
    },
    playbackCommand(
      wallId: string,
      action: "play" | "pause" | "seek",
      position?: number,
    ) {
      const wall = walls.get(wallId);
      if (!wall?.playback || !bootstrap.isAdmin) return false;
      return !!realtime?.client.request(
        "wall.playback_command",
        {
          wall_id: wallId,
          binding_revision: wall.binding.revision,
          expected_playback_revision: wall.playback.revision,
          action,
          ...(action === "seek" ? { position_seconds: position } : {}),
        },
        (response: any) => {
          if (response?.ok && response.state)
            events("wall.playback_state", response.state);
          else if (response && !response.ok)
            services.onError?.(
              t('공유 재생 변경 실패 ({status}). {detail}', 'Shared playback update failed ({status}). {detail}',
                { status: response.status, detail: response.detail || t('다시 시도하세요.', 'Try again.') }),
            );
        },
      );
    },
    move(forward: number, right: number) {
      moving = [forward, right];
    },
    update(patches: ElementDTO[]) {
      for (const patch of patches) {
        const entry = elementNodes.get(patch.id);
        if (!entry) continue;
        if (patch.wall && patch.wall !== entry.wall.id) {
          const destination = structures.get(patch.wall);
          if (!destination) continue;
          destination.node.append(entry.node);
          entry.wall = destination.wall;
        }
        if (
          !entry.source && entry.data.wall_element_type === "gaussian_splat" &&
          patch.splat_url !== undefined &&
          safeMediaUrl(patch.splat_url) !== safeMediaUrl(entry.data.splat_url) &&
          entry.node.hasAttribute("gaussian_splatting")
        ) {
          const cutout = entry.data.cutout_scale
            ? `; cutoutEntity: #cutout-${patch.id}`
            : "";
          // The vendor loads only in init; removal releases its previous worker/GPU resources.
          entry.node.removeAttribute("gaussian_splatting");
          entry.node.setAttribute(
            "gaussian_splatting",
            `src: ${safeMediaUrl(patch.splat_url)}${cutout}`,
          );
        }
        entry.data = { ...entry.data, ...patch };
        entry.node.classList.toggle("movable-object", entry.data.movement === "movable");
        entry.node.dataset.category = entry.data.category || "artwork";
        entry.node.setAttribute(
          "position",
          Object.values(elementPosition(entry.data, entry.wall)).join(" "),
        );
        entry.node.setAttribute(
          "scale",
          `${entry.data.scale_x ?? 1} ${entry.data.scale_y ?? 1} ${entry.data.scale_z ?? 1}`,
        );
        entry.node.setAttribute(
          "rotation",
          `${entry.data.rotation_x || 0} ${entry.data.rotation_y || 0} ${entry.data.rotation_z || 0}`,
        );
        if (entry.source) { entry.source.setData(entry.data); lastResidency = -Infinity; continue; }
        const image = entry.node.querySelector("a-image");
        if (image && patch.image_url)
          image.setAttribute("src", safeMediaUrl(patch.image_url));
        if (patch.gltf_url)
          entry.node
            .querySelector(".gltf-source")
            ?.setAttribute("gltf-model", safeMediaUrl(patch.gltf_url));
      }
    },
    teleport(preset: any) {
      lastResidency = -Infinity;
      camera.setAttribute("position", preset.position);
      camera.setAttribute("rotation", preset.rotation);
      const rotation = vector(preset.rotation);
      const look = camera.components?.["look-controls"];
      if (look?.yawObject)
        look.yawObject.rotation.y = (rotation.y * Math.PI) / 180;
      if (look?.pitchObject)
        look.pitchObject.rotation.x = (rotation.x * Math.PI) / 180;
        camera.emit?.('avatar-teleport', {}, false);
    },
    sound(enabled: boolean) {
      locallyMuted = !enabled;
      realtime?.sound?.(enabled);
      for (const wall of walls.values()) wall.renderer?.setMuted(!enabled);
      media.forEach((video) => {
        video.muted = !enabled;
        if (enabled) void video.play().catch(() => {});
      });
    },
    emit(event: string, payload: any) {
      return realtime?.client.emit(event, payload);
    },
    dispose: life.dispose,
  };
}
