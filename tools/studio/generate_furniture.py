"""Build the N5 XR Studio furniture as groups of boxes, cylinders and rods.

Python stdlib only; run from anywhere. Sizes are metres estimated from photos.
Y is up, the front faces +Z, and the origin is on the floor under the centre.
"""
import json
import math
import struct
from pathlib import Path

OUT = Path(__file__).resolve().parents[2] / 'backend/metamuseum/static/gltf/n5-xr-studio'
BLACK, GREY, STEEL, WHITE = '#1d1f22', '#5d6369', '#aeb4b8', '#eceeec'
WOOD, OAK, LIME, CLOTH, CARD, BLUE = '#c9a06c', '#b98a55', '#a9b92f', '#c4c6c2', '#b58d5c', '#2147c7'


def shade(normal):
    # The room has ambient light only, so depth cues must be in the model.
    return .74 + .26 * normal[1] + .07 * normal[2] + .05 * normal[0]


def box_mesh():
    points, normals, triangles = [], [], []
    for axis in range(3):
        for sign in (-1, 1):
            normal = [0, 0, 0]
            normal[axis] = sign
            start = len(points)
            for a, b in ((-.5, -.5), (.5, -.5), (.5, .5), (-.5, .5)):
                point = [0, 0, 0]
                point[axis], point[(axis + 1) % 3], point[(axis + 2) % 3] = sign / 2, a, b
                points.append(point)
                normals.append(normal)
            order = (0, 1, 2, 0, 2, 3) if sign > 0 else (0, 2, 1, 0, 3, 2)
            triangles += [start + i for i in order]
    return points, normals, triangles


def cylinder_mesh(segments=20):
    points, normals, triangles = [], [], []
    ring = [(math.cos(2 * math.pi * i / segments), math.sin(2 * math.pi * i / segments)) for i in range(segments)]
    for x, z in ring:
        points += [[x, -.5, z], [x, .5, z]]
        normals += [[x, 0, z]] * 2
    for i in range(segments):
        a, b = 2 * i, 2 * ((i + 1) % segments)
        triangles += [a, a + 1, b, b, a + 1, b + 1]
    for y in (-.5, .5):
        centre = len(points)
        points += [[0, y, 0]] + [[x, y, z] for x, z in ring]
        normals += [[0, 2 * y, 0]] * (segments + 1)
        for i in range(segments):
            a, b = centre + 1 + i, centre + 1 + (i + 1) % segments
            triangles += [centre, b, a] if y > 0 else [centre, a, b]
    return points, normals, triangles


SHAPES = {'box': box_mesh(), 'cylinder': cylinder_mesh()}


def turn(axis, degrees):
    half = math.radians(degrees) / 2
    return [math.sin(half) if name == axis else 0 for name in 'xyz'] + [math.cos(half)]


def box(color, size, at, rotation=(0, 0, 0, 1)):
    return 'box', color, size, at, rotation


def cylinder(color, radius, height, at):
    return 'cylinder', color, (radius, height, radius), at, (0, 0, 0, 1)


def rod(color, radius, start, end):
    delta = [b - a for a, b in zip(start, end)]
    length = math.hypot(*delta)
    x, y, z = (d / length for d in delta)
    # Shortest turn from +Y to the rod's direction.
    q = [z, 0, -x, 1 + y] if y > -.9999 else [1, 0, 0, 0]
    norm = math.hypot(*q)
    return 'cylinder', color, (radius, length, radius), [(a + b) / 2 for a, b in zip(start, end)], [n / norm for n in q]


def ring(color, radius, thickness, y, count=16, centre=(0, 0)):
    spots = [(centre[0] + radius * math.cos(2 * math.pi * i / count), y, centre[1] + radius * math.sin(2 * math.pi * i / count))
             for i in range(count)]
    return [rod(color, thickness, spots[i], spots[(i + 1) % count]) for i in range(count)]


def office_chair():
    parts = [cylinder(BLACK, .03, .30, (0, .25, 0)), box(BLACK, (.50, .08, .48), (0, .45, .02)),
             box(LIME, (.42, .52, .025), (0, .84, -.25), turn('x', -8)), box(BLACK, (.05, .34, .04), (0, .60, -.25))]
    for i in range(5):
        a = 2 * math.pi * i / 5 + math.pi / 2
        x, z = .30 * math.cos(a), .30 * math.sin(a)
        parts += [rod(BLACK, .022, (0, .12, 0), (x, .075, z)), cylinder(BLACK, .03, .05, (x, .025, z))]
    for side in (-1, 1):
        parts += [rod(BLACK, .016, (side * .23, .59, -.22), (side * .23, 1.10, -.29)),
                  rod(BLACK, .016, (side * .25, .43, 0), (side * .30, .64, 0)), box(BLACK, (.06, .03, .28), (side * .30, .655, .02))]
    return parts


def round_table():
    parts = [cylinder(WHITE, .50, .025, (0, .7275, 0))]
    for i in range(3):
        a = 2 * math.pi * i / 3 + math.pi / 2
        parts.append(rod(WOOD, .022, (.22 * math.cos(a), .715, .22 * math.sin(a)), (.40 * math.cos(a), .008, .40 * math.sin(a))))
    return parts


def wood_table():
    parts = [box(WOOD, (1.40, .03, .70), (0, .725, 0))]
    for x in (-.55, .55):
        parts += [rod(WHITE, .014, (x, .71, -.28), (x, .01, .30)), rod(WHITE, .014, (x, .71, .28), (x, .01, -.30))]
    return parts + [rod(WHITE, .012, (-.55, .36, 0), (.55, .36, 0))]


def stool():
    return [cylinder(STEEL, .23, .02, (0, .01, 0)), cylinder(STEEL, .035, .34, (0, .19, 0)),
            box(BLACK, (.50, .09, .42), (0, .40, 0)), box(BLACK, (.44, .03, .36), (0, .46, 0))]


def camp_bed():
    parts = [box(GREY, (1.90, .06, .66), (0, .36, 0)), box(GREY, (.32, .05, .60), (-.76, .41, 0), turn('z', -8))]
    for x in (-.65, 0, .65):
        parts += [rod(BLACK, .013, (x, .34, -.30), (x, .013, -.26)), rod(BLACK, .013, (x, .34, .30), (x, .013, .26)),
                  rod(BLACK, .013, (x, .013, -.26), (x, .013, .26))]
    return parts


def folding_screen():
    parts = []
    for left, right in ((-.80, 0), (0, .80)):
        middle = (left + right) / 2
        parts.append(box(CLOTH, (.74, 1.45, .012), (middle, .97, 0)))
        parts += [box('#b3b5b1', (.02, 1.45, .02), (left + .10 + i * .12, .97, 0)) for i in range(6)]
    for x in (-.80, 0, .80):
        parts += [rod(STEEL, .016, (x, .06, 0), (x, 1.75, 0)), rod(STEEL, .014, (x, .06, -.20), (x, .06, .20))]
        parts += [cylinder(GREY, .03, .05, (x, .025, z)) for z in (-.20, .20)]
    return parts + [rod(STEEL, .016, (-.80, y, 0), (.80, y, 0)) for y in (.22, 1.75)]


def treadmill():
    parts = [cylinder(BLACK, .66, .24, (0, .12, 0)), cylinder(GREY, .50, .02, (0, .25, 0)),
             rod(BLACK, .035, (0, .24, -.58), (0, 1.35, -.42)), box(BLACK, (.16, .62, .12), (0, 1.40, -.46)),
             rod(BLACK, .02, (0, 1.05, -.42), (0, 1.05, -.20)), box('#3aa5d8', (.12, .05, .01), (0, .14, .66))]
    return parts + ring(WHITE, .58, .012, .245) + ring(BLACK, .18, .045, 1.05, 12)


def shelf():
    parts = [rod(BLACK, .02, (x, 0, z), (x, 2.0, z)) for x in (-.90, .90) for z in (-.22, .22)]
    for y in (.12, .72, 1.32, 1.92):
        parts += [box(OAK, (1.80, .025, .46), (0, y, 0)), box(BLACK, (1.80, .06, .02), (0, y - .03, .23))]
    items = [(CARD, .40, .30, -.62), (BLACK, .34, .34, -.16), (WHITE, .30, .22, .24), (CARD, .36, .36, .64)]
    for row, y in enumerate((.1325, .7325, 1.3325)):
        for i, (color, width, height, x) in enumerate(items[row:] + items[:row]):
            parts.append(box(color, (width, height, .34), (-.62 + i * .42, y + height / 2, 0)))
    return parts


def display_stand(color, height):
    return [box(color, (.80, .05, .55), (0, .025, 0)), box(color, (.09, height, .06), (-.14, height / 2, 0)),
            box(color, (.09, height, .06), (.14, height / 2, 0)), box(color, (.60, .30, .04), (0, height, .02))]


def desk():
    parts = [box(WHITE, (1.40, .03, .70), (0, .985, 0)), box(BLACK, (.60, .36, .03), (0, 1.33, -.16)),
             box(BLACK, (.05, .24, .04), (0, 1.12, -.19)), box(BLACK, (.24, .02, .18), (0, 1.01, -.17))]
    for x in (-.55, .55):
        parts += [box(BLACK, (.08, .94, .08), (x, .50, 0)), box(BLACK, (.09, .04, .62), (x, .02, 0))]
    return parts


def waste_bin():
    return [cylinder(BLUE, .14, .32, (0, .16, 0)), cylinder(BLACK, .125, .004, (0, .322, 0))] + ring('#3b62e0', .14, .007, .32, 16)


FURNITURE = {
    'office-chair': office_chair(), 'round-table': round_table(), 'wood-table': wood_table(), 'stool': stool(),
    'camp-bed': camp_bed(), 'folding-screen': folding_screen(), 'treadmill': treadmill(), 'shelf': shelf(),
    'tv-stand': display_stand(BLACK, 1.40), 'white-stand': display_stand(WHITE, .90), 'desk': desk(), 'bin': waste_bin(),
}


def rotate(q, v):
    x, y, z, w = q
    t = [2 * (y * v[2] - z * v[1]), 2 * (z * v[0] - x * v[2]), 2 * (x * v[1] - y * v[0])]
    return [v[0] + w * t[0] + y * t[2] - z * t[1], v[1] + w * t[1] + z * t[0] - x * t[2], v[2] + w * t[2] + x * t[1] - y * t[0]]


def bounds(parts):
    points = [[a + b for a, b in zip(rotate(q, [p * s for p, s in zip(point, size)]), at)]
              for shape, _, size, at, q in parts for point in SHAPES[shape][0]]
    return [min(p[i] for p in points) for i in range(3)], [max(p[i] for p in points) for i in range(3)]


def linear(color):
    values = [int(color[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return [v / 12.92 if v <= .04045 else ((v + .055) / 1.055) ** 2.4 for v in values] + [1]


def glb(name, parts):
    doc = dict(asset=dict(version='2.0', generator='N5 XR Studio furniture'), scene=0, scenes=[dict(nodes=[0])],
               nodes=[dict(name=name, children=list(range(1, len(parts) + 1)))], meshes=[], materials=[], accessors=[], bufferViews=[])
    binary, attributes, meshes, materials = bytearray(), {}, {}, {}

    def accessor(rows, code, component, kind, target, **extra):
        data = b''.join(struct.pack('<' + code * len(row), *row) for row in rows)
        doc['bufferViews'].append(dict(buffer=0, byteOffset=len(binary), byteLength=len(data), target=target))
        binary.extend(data + b'\0' * (-len(data) % 4))
        doc['accessors'].append(dict(bufferView=len(doc['bufferViews']) - 1, componentType=component, count=len(rows), type=kind, **extra))
        return len(doc['accessors']) - 1

    for shape, color, size, at, rotation in parts:
        if shape not in attributes:
            points, normals, triangles = SHAPES[shape]
            extent = dict(min=[min(p[i] for p in points) for i in range(3)], max=[max(p[i] for p in points) for i in range(3)])
            attributes[shape] = dict(
                attributes=dict(POSITION=accessor(points, 'f', 5126, 'VEC3', 34962, **extent),
                                NORMAL=accessor(normals, 'f', 5126, 'VEC3', 34962),
                                COLOR_0=accessor([[min(1, shade(n))] * 3 for n in normals], 'f', 5126, 'VEC3', 34962)),
                indices=accessor([[i] for i in triangles], 'H', 5123, 'SCALAR', 34963))
        if color not in materials:
            materials[color] = len(doc['materials'])
            doc['materials'].append(dict(pbrMetallicRoughness=dict(baseColorFactor=linear(color), metallicFactor=0, roughnessFactor=.8)))
        if (shape, color) not in meshes:
            meshes[shape, color] = len(doc['meshes'])
            doc['meshes'].append(dict(primitives=[dict(attributes[shape], material=materials[color])]))
        doc['nodes'].append(dict(mesh=meshes[shape, color], translation=list(at), rotation=list(rotation), scale=list(size)))
    doc['buffers'] = [dict(byteLength=len(binary))]
    text = json.dumps(doc, separators=(',', ':')).encode()
    text += b' ' * (-len(text) % 4)
    return (struct.pack('<III', 0x46546C67, 2, 28 + len(text) + len(binary)) + struct.pack('<II', len(text), 0x4E4F534A) + text
            + struct.pack('<II', len(binary), 0x004E4942) + bytes(binary))


if __name__ == '__main__':
    OUT.mkdir(parents=True, exist_ok=True)
    for name, parts in FURNITURE.items():
        low, high = bounds(parts)
        assert abs(low[1]) < .02, f'{name} does not stand on the floor: {low[1]:.3f} m'
        data = glb(name, parts)
        (OUT / (name + '.glb')).write_bytes(data)
        print(f'{name}: {len(parts)} parts, {high[0]-low[0]:.2f} x {high[1]-low[1]:.2f} x {high[2]-low[2]:.2f} m, {len(data)} bytes')
