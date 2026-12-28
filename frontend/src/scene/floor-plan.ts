type Corner = { x: number; y: number; z: number };

/** Outline of a box seen from above, as world [x, z] points. `matrix` is a column-major 4x4 matrix. */
export function floorOutline({ min, max }: { min: Corner; max: Corner }, matrix: ArrayLike<number>): [number, number][] {
  const points: [number, number][] = [];
  for (const x of [min.x, max.x]) for (const y of [min.y, max.y]) for (const z of [min.z, max.z])
    points.push([
      matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12],
      matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14],
    ]);
  // Convex hull (monotone chain): works for a box turned any way.
  points.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list: typeof points) => {
    const chain: typeof points = [];
    for (const p of list) {
      while (chain.length > 1) {
        const [a, b] = chain.slice(-2);
        if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 1e-9) break;
        chain.pop();
      }
      chain.push(p);
    }
    return chain.slice(0, -1);
  };
  return [...half(points), ...half([...points].reverse())];
}
