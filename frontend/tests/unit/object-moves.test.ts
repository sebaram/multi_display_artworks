import { afterEach, expect, it, vi } from 'vitest';
import * as THREE from '../../src/wall-engine/reference/vendor/three.module.js';
import { mountRoom } from '../../src/scene/mountRoom';
import { floorOutline } from '../../src/scene/floor-plan';

afterEach(() => { vi.unstubAllGlobals(); document.body.replaceChildren(); });

async function room(movement: string | undefined, isAdmin = false) {
  vi.stubGlobal('AFRAME', { components: { 'boundary-clamp': {} }, THREE: {
    Raycaster: THREE.Raycaster, Vector2: THREE.Vector2, Vector3: THREE.Vector3, Quaternion: THREE.Quaternion, Plane: THREE.Plane,
  } });
  const emit = vi.fn(), onMoves = vi.fn(), onDrag = vi.fn(), onSelect = vi.fn(), host = document.createElement('div');
  document.body.append(host);
  const instance = mountRoom({ container: host, bootstrap: { roomId: 'room', isAdmin, walls: [{
    id: 'floor', position: '0 0 0', rotation: '-90 0 0', width: 6, height: 6, depth: 0,
    elements: [{ id: 'box', wall: 'floor', wall_element_type: 'webpage', movement, position_x: 1, position_y: 1 }],
  }] } as any, services: { onMoves, onDrag, onSelect, startRealtime: () => ({ client: { emit, request() {} }, dispose() {} }) } });
  const scene = instance.scene as any;
  scene.camera = new THREE.PerspectiveCamera(60, 1, .1, 100);
  scene.camera.position.set(0, 4, 4); scene.camera.lookAt(0, 0, 0); scene.camera.updateMatrixWorld(true);
  scene.canvas = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }) };
  const floor: any = host.querySelector('a-entity[data-wall-id="floor"]'), node: any = host.querySelector('[data-element-id="box"]');
  floor.object3D = new THREE.Object3D(); floor.object3D.rotation.x = -Math.PI / 2;
  node.object3D = new THREE.Object3D(); node.object3D.position.set(1, 1, 0);
  floor.object3D.add(node.object3D); floor.object3D.updateMatrixWorld(true);
  scene.dispatchEvent(new Event('loaded')); await Promise.resolve();
  const pointer = (type: string, target: EventTarget, x: number, y: number) =>
    target.dispatchEvent(Object.assign(new Event(type), { clientX: x, clientY: y }));
  // Grab the object 0.8 m above the floor, as when pointing at the back of a chair.
  const grab = new THREE.Vector3(1, .8, -1), at = grab.clone().project(scene.camera);
  const [x, y] = [(at.x + 1) * 50, (1 - at.y) * 50];
  node.dispatchEvent(new CustomEvent('mousedown', { detail: { cursorEl: scene, intersection: { point: grab } } }));
  return { instance, node, emit, onMoves, onDrag, onSelect, pointer, scene, x, y };
}

it('a visitor drags a movable object without a jump and tells the room', async () => {
  const r = await room('movable');
  r.pointer('pointermove', r.scene, r.x, r.y);
  expect(r.onMoves).not.toHaveBeenCalled(); // Holding still does not move it.
  r.pointer('pointermove', r.scene, r.x + 10, r.y);
  r.pointer('pointerup', window, r.x + 10, r.y);
  const sent = r.emit.mock.calls.filter(([name]) => name === 'object.move').at(-1)![1];
  expect(sent).toMatchObject({ room_id: 'room', element_id: 'box' });
  expect(sent.position_x).toBeGreaterThan(1.2);
  expect(sent.position_y).toBeCloseTo(1, 1); // Sideways stays sideways.
  expect(r.onDrag).not.toHaveBeenCalled();
  r.node.dispatchEvent(new Event('click'));
  expect(r.onSelect).not.toHaveBeenCalled(); // The end of a drag is not a click.
  r.instance.dispose();
});

it.each([undefined, 'fixed', 'linked'])('a visitor cannot drag a %s object', async movement => {
  const r = await room(movement);
  r.pointer('pointermove', r.scene, r.x + 10, r.y);
  r.pointer('pointerup', window, r.x + 10, r.y);
  expect(r.emit.mock.calls.filter(([name]) => name === 'object.move')).toEqual([]);
  expect(r.onDrag).not.toHaveBeenCalled();
  r.instance.dispose();
});

it('an administrator dragging a linked object edits its saved place', async () => {
  const r = await room('linked', true);
  r.pointer('pointermove', r.scene, r.x + 10, r.y);
  expect(r.onDrag).toHaveBeenCalledWith('box', expect.objectContaining({ position_x: expect.any(Number) }));
  expect(r.emit.mock.calls.filter(([name]) => name === 'object.move')).toEqual([]);
  r.instance.dispose();
});

it('outlines a turned box from above', () => {
  const matrix = new THREE.Matrix4().makeRotationY(Math.PI / 4).setPosition(2, 0, 3);
  const outline = floorOutline({ min: { x: -1, y: 0, z: -1 }, max: { x: 1, y: 2, z: 1 } }, matrix.elements);
  expect(outline).toHaveLength(4);
  for (const [x, z] of outline) expect(Math.hypot(x - 2, z - 3)).toBeCloseTo(Math.SQRT2);
});
