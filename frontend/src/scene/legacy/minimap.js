import { translate as t, subscribeLocale } from '../../app/locale-state.js';

const COLORS = {
  display: '#7FB2FF',
  artwork: '#FF6E6E',
  furniture: '#8B93A7',
  movable: '#FFB74D',
  linked: '#CE93D8',
  preset: '#FFD700',
  me: '#00E676',
};
const PADDING = 6;

function positionParts(value) {
  const [x = 0, , z = 0] = typeof value === 'string' ? value.split(' ').map(Number) : [value?.x, 0, value?.z];
  return { x: Number(x) || 0, z: Number(z) || 0 };
}

/** One scale for both axes, so distances and angles look as they are in the room. */
export function planView(boundary, width, height) {
  const [minX, maxX, minZ, maxZ] = ['min_x', 'max_x', 'min_z', 'max_z'].map((key) => Number(boundary[key]));
  const rangeX = maxX - minX || 1, rangeZ = maxZ - minZ || 1;
  const scale = Math.min((width - 2 * PADDING) / rangeX, (height - 2 * PADDING) / rangeZ);
  const left = (width - rangeX * scale) / 2, top = (height - rangeZ * scale) / 2;
  return {
    left, top, width: rangeX * scale, height: rangeZ * scale, area: rangeX * rangeZ,
    toScreen: (x, z) => ({ x: left + (x - minX) * scale, y: top + (z - minZ) * scale }),
    toWorld: (x, y) => ({
      x: Math.max(minX, Math.min(maxX, minX + (x - left) / scale)),
      z: Math.max(minZ, Math.min(maxZ, minZ + (y - top) / scale)),
    }),
  };
}

/** Something that can move shows how; otherwise the colour shows what it is. */
const objectColor = ({ movement, category }) => COLORS[movement] ?? COLORS[category] ?? COLORS.furniture;

function outlineArea(outline) {
  return Math.abs(outline.reduce((sum, [x, z], i) => {
    const [nextX, nextZ] = outline[(i + 1) % outline.length];
    return sum + x * nextZ - nextX * z;
  }, 0)) / 2;
}

/** Smallest objects last: drawn on top and found first. A scan of the whole room is not an object on the plan. */
function visibleObjects(plan, view) {
  return plan.objects.filter(({ outline }) => outline.length && outlineArea(outline) < view.area / 2)
    .sort((a, b) => outlineArea(b.outline) - outlineArea(a.outline));
}

export function objectAt(plan, view, x, y) {
  const tolerance = 5;
  return visibleObjects(plan, view).reverse().find(({ outline, category }) => {
    if (category === 'structure') return false;
    const points = outline.map(([worldX, worldZ]) => view.toScreen(worldX, worldZ));
    let inside = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i, i += 1) {
      const a = points[i], b = points[j];
      if ((a.y > y) !== (b.y > y) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
      const length = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
      const along = length ? Math.max(0, Math.min(1, ((x - a.x) * (b.x - a.x) + (y - a.y) * (b.y - a.y)) / length)) : 0;
      if (Math.hypot(x - a.x - along * (b.x - a.x), y - a.y - along * (b.y - a.y)) <= tolerance) return true;
    }
    return inside;
  });
}

function drawRoomMap(context, width, height, { presets, boundary, plan, labels, hovered }) {
  const view = planView(boundary, width, height);
  const { toScreen } = view;
  const trace = (outline) => {
    context.beginPath();
    outline.forEach(([x, z], index) => {
      const point = toScreen(x, z);
      if (index) context.lineTo(point.x, point.y);
      else context.moveTo(point.x, point.y);
    });
    context.closePath();
  };
  const centre = (outline) => {
    const points = outline.map(([x, z]) => toScreen(x, z));
    const middle = (key) => (Math.min(...points.map((p) => p[key])) + Math.max(...points.map((p) => p[key]))) / 2;
    return { x: middle('x'), y: middle('y') };
  };
  const names = [];

  context.clearRect(0, 0, width, height);
  context.fillStyle = 'rgba(20,25,50,0.95)';
  context.fillRect(0, 0, width, height);
  context.fillStyle = 'rgba(255,255,255,0.06)';
  context.fillRect(view.left, view.top, view.width, view.height);
  context.strokeStyle = 'rgba(255,255,255,0.35)';
  context.lineWidth = 1;
  context.strokeRect(view.left, view.top, view.width, view.height);

  visibleObjects(plan, view).forEach((object) => {
    const active = object.selected || object.id === hovered;
    trace(object.outline);
    context.globalAlpha = active ? 0.95 : 0.6;
    context.fillStyle = objectColor(object);
    if (object.category !== 'structure') context.fill();
    context.globalAlpha = 1;
    context.strokeStyle = active ? '#FFFFFF' : objectColor(object);
    context.lineWidth = active ? 2 : 1;
    context.stroke();
    names.push({ text: object.name, at: centre(object.outline), color: '#FFFFFF', first: active });
  });

  plan.surfaces.filter(({ flat, outline }) => !flat && outline.length).forEach((surface) => {
    trace(surface.outline);
    context.strokeStyle = COLORS.display;
    context.lineWidth = 3;
    context.stroke();
    names.push({ text: surface.name, at: centre(surface.outline), color: COLORS.display, first: true });
  });

  presets.forEach((preset) => {
    const position = positionParts(preset.position);
    const at = toScreen(position.x, position.z);
    context.strokeStyle = COLORS.preset;
    context.lineWidth = 1.5;
    context.beginPath();
    context.arc(at.x, at.y, 3.5, 0, Math.PI * 2);
    context.stroke();
    names.push({ text: preset.name, at, color: COLORS.preset });
  });

  const person = ({ x, z, heading }, color, size) => {
    const at = toScreen(x, z);
    context.save();
    context.translate(at.x, at.y);
    context.rotate(heading);
    context.beginPath();
    context.moveTo(0, -size);
    context.lineTo(size * 0.7, size * 0.7);
    context.lineTo(0, size * 0.35);
    context.lineTo(-size * 0.7, size * 0.7);
    context.closePath();
    context.fillStyle = color;
    context.fill();
    context.strokeStyle = 'rgba(0,0,0,0.7)';
    context.lineWidth = 1;
    context.stroke();
    context.restore();
    return at;
  };
  const size = labels ? 9 : 6;
  plan.people.forEach((other) => {
    const at = person(other, other.color || '#FFFFFF', size);
    names.push({ text: other.name, at, color: '#FFFFFF', first: true });
  });
  if (plan.me) names.push({ text: t('나', 'You'), at: person(plan.me, COLORS.me, size), color: COLORS.me, first: true });

  if (!labels) return;
  context.font = '12px sans-serif';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  const placed = [];
  names.sort((a, b) => Number(!!b.first) - Number(!!a.first)).forEach(({ text, at, color }) => {
    const label = String(text ?? '');
    const half = context.measureText(label).width / 2 + 2;
    const x = Math.max(half, Math.min(width - half, at.x));
    // Take the first free spot; an object without one is still named on hover.
    const y = [at.y + 16, at.y - 16, at.y].find((candidate) => candidate > 7 && candidate < height - 7
      && !placed.some((other) => Math.abs(other.x - x) < other.half + half && Math.abs(other.y - candidate) < 14));
    if (!label || y === undefined) return;
    placed.push({ x, y, half });
    context.strokeStyle = 'rgba(12,16,35,0.9)';
    context.lineWidth = 3;
    context.strokeText(label, x, y);
    context.fillStyle = color;
    context.fillText(label, x, y);
  });
}

function createLegend(document, label) {
  const legend = document.createElement('ul');
  label(legend, '지도 범례', 'Map legend', 'aria-label');
  legend.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px 16px;list-style:none;padding:0;margin:12px 0 0;font:13px sans-serif;';
  [
    ['화면·벽', 'Display', COLORS.display],
    ['작품', 'Artwork', COLORS.artwork],
    ['가구', 'Furniture', COLORS.furniture],
    ['건물 (외곽선)', 'Building (outline)', COLORS.furniture, true],
    ['이동 가능', 'Movable', COLORS.movable],
    ['실물 연동', 'Linked to a real object', COLORS.linked],
    ['지정 위치', 'Saved location', COLORS.preset],
    ['나', 'You', COLORS.me],
  ].forEach(([ko, en, color, outline]) => {
    const item = document.createElement('li');
    item.style.cssText = 'display:flex;align-items:center;gap:6px;';
    const swatch = document.createElement('span');
    swatch.setAttribute('aria-hidden', 'true');
    swatch.style.cssText = `display:inline-block;width:12px;height:12px;border-radius:50%;box-sizing:border-box;border:2px solid ${color};background:${outline ? 'transparent' : color};`;
    const text = document.createElement('span');
    label(text, ko, en);
    item.append(swatch, text);
    legend.appendChild(item);
  });
  return legend;
}

/** @param {any} options */
export function mountMinimap({
  presets = [],
  boundary,
  getPlan = () => ({ surfaces: [], objects: [], people: [], me: undefined }),
  onSelect,
  onGo,
  document,
  requestAnimationFrame,
  cancelAnimationFrame,
}) {
  const labels = [];
  function label(element, ko, en, attribute) {
    const update = () => {
      if (attribute) element.setAttribute(attribute, t(ko, en));
      else element.textContent = t(ko, en);
    };
    labels.push(update);
    update();
  }
  const view = document.defaultView ?? globalThis.window;
  const requestFrame = requestAnimationFrame ?? view?.requestAnimationFrame?.bind(view);
  const cancelFrame = cancelAnimationFrame ?? view?.cancelAnimationFrame?.bind(view);

  const canvas = document.createElement('canvas');
  canvas.setAttribute('id', 'minimap-canvas');
  canvas.setAttribute('role', 'button');
  canvas.setAttribute('tabindex', '0');
  label(canvas, '확대 방 지도 열기', 'Open expanded room map', 'aria-label');
  label(canvas, '확대 방 지도 열기', 'Open expanded room map', 'title');
  const pixelRatio = Math.min(2, view?.devicePixelRatio || 1);
  canvas.width = 110 * pixelRatio;
  canvas.height = 110 * pixelRatio;
  canvas.style.cssText = 'position:fixed;top:10px;right:10px;width:110px;height:110px;opacity:0.85;border-radius:8px;border:2px solid rgba(255,255,255,0.3);z-index:9999;cursor:pointer;background:rgba(20,20,40,0.9);';

  const dialog = document.createElement('dialog');
  dialog.setAttribute('aria-labelledby', 'expanded-map-title');
  dialog.style.cssText = 'width:min(80vw,800px);max-width:800px;max-height:80vh;overflow:auto;border:1px solid rgba(255,255,255,0.35);border-radius:12px;padding:18px;background:rgba(12,16,35,0.98);color:white;box-shadow:0 20px 60px rgba(0,0,0,0.55);';

  const header = document.createElement('div');
  header.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:16px;margin-bottom:12px;';
  const title = document.createElement('h2');
  title.setAttribute('id', 'expanded-map-title');
  label(title, '방 지도', 'Room map');
  title.style.cssText = 'font:600 20px sans-serif;margin:0;';
  const closeButton = document.createElement('button');
  closeButton.setAttribute('type', 'button');
  label(closeButton, '확대 지도 닫기', 'Close expanded map', 'aria-label');
  label(closeButton, '닫기', 'Close');
  closeButton.style.cssText = 'padding:7px 12px;border:0;border-radius:6px;background:#44506f;color:white;cursor:pointer;';
  header.append(title, closeButton);

  const mapContainer = document.createElement('div');
  mapContainer.style.cssText = 'width:100%;min-width:0;';
  const expandedCanvas = document.createElement('canvas');
  expandedCanvas.setAttribute('role', 'img');
  label(expandedCanvas, '화면, 물체, 사람을 실제 비율로 표시하는 방 지도', 'Room map showing displays, objects and people to scale', 'aria-label');
  expandedCanvas.style.cssText = 'display:block;margin:0 auto;border-radius:8px;cursor:pointer;background:rgba(20,20,40,0.95);';
  mapContainer.appendChild(expandedCanvas);
  const hint = document.createElement('p');
  hint.style.cssText = 'margin:10px 0 0;font:13px sans-serif;color:#c9d1e3;';
  label(hint, '물체를 누르면 정보를, 바닥을 누르면 그 자리로 이동합니다.', 'Click an object for its details, or the floor to go there.');
  dialog.append(header, mapContainer, hint, createLegend(document, label));
  const unsubscribeLocale = subscribeLocale(() => labels.forEach(update => update()));

  document.body.append(canvas, dialog);
  const compactContext = canvas.getContext('2d');
  const expandedContext = expandedCanvas.getContext('2d');
  let frameId = null;
  let destroyed = false;
  let lastPaint = -Infinity;

  let expandedSize = { width: 280, height: 280 }, hovered;

  function sizeExpandedCanvas() {
    const measured = mapContainer.getBoundingClientRect?.().width || mapContainer.clientWidth || 640;
    const ratio = ((boundary.max_z - boundary.min_z) || 1) / ((boundary.max_x - boundary.min_x) || 1);
    const width = Math.floor(Math.max(200, Math.min(measured, 760, ((view?.innerHeight || 900) * 0.8 - 210) / ratio)));
    expandedSize = { width, height: Math.floor(Math.max(120, width * ratio)) };
    expandedCanvas.width = expandedSize.width * pixelRatio;
    expandedCanvas.height = expandedSize.height * pixelRatio;
    expandedCanvas.style.width = `${expandedSize.width}px`;
    expandedCanvas.style.height = `${expandedSize.height}px`;
  }

  function render() {
    const state = { presets, boundary, plan: getPlan() };
    compactContext.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    drawRoomMap(compactContext, 110, 110, state);
    if (dialog.open) {
      expandedContext.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
      drawRoomMap(expandedContext, expandedSize.width, expandedSize.height, { ...state, labels: true, hovered });
    }
  }

  function pointed(event) {
    const rect = expandedCanvas.getBoundingClientRect();
    const x = event.clientX - rect.left, y = event.clientY - rect.top;
    const mapView = planView(boundary, expandedSize.width, expandedSize.height);
    return { object: objectAt(getPlan(), mapView, x, y), floor: mapView.toWorld(x, y) };
  }

  function onMapMove(event) {
    hovered = pointed(event).object?.id;
  }

  function onMapClick(event) {
    const { object, floor } = pointed(event);
    closeDialog();
    if (object) onSelect?.(object.id);
    else onGo?.(floor.x, floor.z);
  }

  function tick(time = 0) {
    if (destroyed) return;
    if (time - lastPaint >= 100) { render(); lastPaint = time; }
    frameId = requestFrame?.(tick) ?? null;
  }

  function restoreFocus() {
    canvas.focus();
  }

  function closeDialog() {
    if (dialog.open) dialog.close();
    restoreFocus();
  }

  function openDialog() {
    if (dialog.open) return;
    dialog.showModal();
    sizeExpandedCanvas();
    render();
    closeButton.focus();
  }

  function onCanvasKeydown(event) {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    openDialog();
  }

  function onDialogClick(event) {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    const outside = event.clientX < rect.left
      || event.clientX > rect.right
      || event.clientY < rect.top
      || event.clientY > rect.bottom;
    if (outside) closeDialog();
  }

  function onDialogKeydown(event) {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    closeDialog();
  }

  function onDialogCancel(event) {
    event.preventDefault();
    closeDialog();
  }

  function onResize() {
    if (!dialog.open) return;
    sizeExpandedCanvas();
    render();
  }

  canvas.addEventListener('click', openDialog);
  canvas.addEventListener('keydown', onCanvasKeydown);
  expandedCanvas.addEventListener('pointermove', onMapMove);
  expandedCanvas.addEventListener('click', onMapClick);
  closeButton.addEventListener('click', closeDialog);
  dialog.addEventListener('click', onDialogClick);
  dialog.addEventListener('keydown', onDialogKeydown);
  dialog.addEventListener('cancel', onDialogCancel);
  dialog.addEventListener('close', restoreFocus);
  view?.addEventListener?.('resize', onResize);

  render();
  frameId = requestFrame?.(tick) ?? null;

  return {
    canvas,
    dialog,
    expandedCanvas,
    destroy() {
      unsubscribeLocale();
      destroyed = true;
      if (frameId !== null) cancelFrame?.(frameId);
      view?.removeEventListener?.('resize', onResize);
      if (dialog.open) dialog.close();
      canvas.remove();
      dialog.remove();
    },
  };
}
