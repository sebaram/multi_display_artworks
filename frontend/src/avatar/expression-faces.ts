import type { Face } from "./expressions";

/** Simple drawn faces for the common humanoid, which itself only has a friendly and a calm one. */
export function createExpressionFaces(THREE: any, anchor: any) {
  const root = new THREE.Group(); root.name = "ExpressionFaces"; anchor.add(root);
  const ink = new THREE.MeshBasicMaterial({ color: "#292b34" });
  const red = new THREE.MeshBasicMaterial({ color: "#8c2f3a", side: THREE.DoubleSide });
  const white = new THREE.MeshBasicMaterial({ color: "#f4f4ed" });
  const blue = new THREE.MeshBasicMaterial({ color: "#58a6e8" });
  const geometries = new Set<any>();
  const part = (parent: any, geometry: any, material: any, x: number, y: number, turn = 0, z = -0.143) => {
    geometries.add(geometry);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z); mesh.rotation.z = turn; parent.add(mesh);
    return mesh;
  };
  const arc = (parent: any, radius: number, x: number, y: number, up: boolean) =>
    part(parent, new THREE.TorusGeometry(radius, 0.0042, 5, 12, Math.PI), ink, x, y, up ? 0 : Math.PI);
  const oval = (parent: any, w: number, h: number, material: any, x: number, y: number, z?: number) =>
    part(parent, new THREE.SphereGeometry(1, 12, 8), material, x, y, 0, z).scale.set(w, h, 0.004);
  const build: Record<Exclude<Face, "none">, (group: any) => void> = {
    smile(g) { for (const x of [-0.05, 0.05]) arc(g, 0.018, x, 0.025, true); arc(g, 0.036, 0, -0.022, false); },
    laugh(g) {
      for (const x of [-0.05, 0.05]) arc(g, 0.02, x, 0.025, true);
      part(g, new THREE.CircleGeometry(0.044, 16, Math.PI, Math.PI), red, 0, -0.012);
    },
    surprise(g) {
      for (const x of [-0.05, 0.05]) {
        oval(g, 0.024, 0.028, white, x, 0.03); oval(g, 0.011, 0.011, ink, x, 0.03, -0.147);
        part(g, new THREE.BoxGeometry(0.042, 0.007, 0.004), ink, x, 0.078);
      }
      oval(g, 0.02, 0.028, red, 0, -0.04);
    },
    sad(g) {
      for (const x of [-0.05, 0.05]) {
        oval(g, 0.012, 0.014, ink, x, 0.025);
        part(g, new THREE.BoxGeometry(0.044, 0.007, 0.004), ink, x, 0.06, x > 0 ? -0.4 : 0.4);
      }
      arc(g, 0.028, 0, -0.056, true); oval(g, 0.008, 0.013, blue, 0.056, -0.008);
    },
    angry(g) {
      for (const x of [-0.05, 0.05]) {
        oval(g, 0.012, 0.014, ink, x, 0.022);
        part(g, new THREE.BoxGeometry(0.046, 0.01, 0.004), ink, x, 0.052, x > 0 ? 0.45 : -0.45);
      }
      arc(g, 0.028, 0, -0.054, true);
    },
  };
  const groups = new Map<Face, any>();
  return {
    /** Faces are built the first time they are shown; most avatars never need them. */
    show(face: Face) {
      if (face !== "none" && !groups.has(face)) {
        const group = new THREE.Group(); group.name = `Face-${face}`; root.add(group);
        build[face](group); groups.set(face, group);
      }
      for (const [name, group] of groups) group.visible = name === face;
    },
    dispose() {
      root.removeFromParent();
      geometries.forEach((g) => g.dispose());
      for (const material of [ink, red, white, blue]) material.dispose();
    },
  };
}
