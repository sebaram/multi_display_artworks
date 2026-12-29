"""Create the lab room: one wall per physical display, plus an optional room scan.

Run again with --scan FILE to copy in a new scan and replace the old one. Existing displays keep any corrections.
--furniture adds the models from tools/studio/generate_furniture.py; pieces already placed stay where they are
and only get a category if they have none.
"""
import argparse
import shutil
import sys
from pathlib import Path
from urllib.parse import quote
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'backend'))
from metamuseum import models as m
from metamuseum.config import Settings
from metamuseum.db import connect_database, disconnect_database
from metamuseum.services import gallery, wall_designs

ROOM = 'N5 XR Studio'
SCAN = 'N5 XR Studio scan'
MODELS = {'.glb', '.gltf'}
SPLATS = {'.ply', '.splat', '.spz', '.sog'}
# Estimated from photos, not measured. Metres; origin at floor centre, +X towards
# the large black wall, -Z towards the windows. Position is the display's centre.
DISPLAYS = [
    # name, position, rotation, width, height, depth, color, preset
    ('N5 XR Studio floor', '0 0 0', '-90 0 0', 7.0, 7.0, .02, '#1f9d55', None),
    ('N5 XR Studio large wall', '3.4 1.4 0.2', '0 -90 0', 5.0, 2.7, .06, '#15161a', 'builtin:9'),
    ('N5 XR Studio TV', '-2.1 1.5 -2.7', '0 0 0', 1.43, .81, .06, '#101114', 'builtin:8'),
    ('N5 XR Studio white display 1', '-0.5 1.0 -2.3', '0 0 0', 1.35, .8, .06, '#e8e8e8', 'builtin:10'),
    ('N5 XR Studio white display 2', '1.0 1.0 -2.3', '0 0 0', 1.35, .8, .06, '#e8e8e8', 'builtin:11'),
]

MODEL_URL = '/static/gltf/n5-xr-studio/'
FURNITURE = [
    # name, model, world x, world z, turn in degrees (0 faces the entrance side)
    ('TV stand', 'tv-stand', -2.1, -2.8, 0), ('white stand 1', 'white-stand', -.5, -2.4, 0),
    ('white stand 2', 'white-stand', 1.0, -2.4, 0), ('camp bed', 'camp-bed', -.2, -1.5, 0),
    ('folding screen', 'folding-screen', 2.4, -1.9, -8), ('wood table', 'wood-table', 2.2, -.3, 0),
    ('round table', 'round-table', .8, .5, 0), ('chair 1', 'office-chair', .7, -.55, 10),
    ('chair 2', 'office-chair', 1.4, 1.45, 200), ('chair 3', 'office-chair', 2.7, .75, 215),
    ('stool 1', 'stool', -.6, .8, 15), ('stool 2', 'stool', -.3, .1, -10),
    ('treadmill', 'treadmill', -.5, 2.7, 180), ('desk', 'desk', 2.4, 2.7, 180),
    ('bin', 'bin', 1.3, 2.5, 0), ('shelf', 'shelf', -3.2, 1.0, 90),
]


def scan_resource(name):
    suffix = Path(name).suffix.lower()
    if suffix not in MODELS | SPLATS:
        raise SystemExit(f'Unsupported scan type {suffix or "(none)"}: use {", ".join(sorted(MODELS | SPLATS))}')
    return 'gltfs' if suffix in MODELS else 'splats'


def store_scan(settings, source):
    scan_resource(source.name)
    if not source.is_file():
        raise SystemExit(f'Scan file not found: {source}')
    target = Path(settings.media_root) / 'scans' / source.name
    if source.resolve() != target.resolve():
        target.parent.mkdir(exist_ok=True)
        shutil.copyfile(source, target)
    return '/static/scans/' + quote(source.name)


def set_scan(floor, url):
    resource = scan_resource(url)
    for old_resource in ('gltfs', 'splats'):
        old = m_named(old_resource, SCAN)
        if old and old_resource != resource:
            gallery.delete(old_resource, str(old.pk))
    existing = m_named(resource, SCAN)
    if resource == 'gltfs':
        # Models are Y-up; the floor's own up direction is its local Z.
        values = dict(gltf_url=url, default_rotation='90 0 0', position_z=0.)
    else:
        values = dict(splat_url=url, rotation_x=90.)
    values['category'] = 'structure'
    if existing:
        # Keep alignment made in the editor; only the file changes.
        gallery.save(resource, {k: v for k, v in values.items() if k.endswith('_url')}, str(existing.pk))
    else:
        gallery.save(resource, dict(name=SCAN, description='Scan of the real room', wall=str(floor.pk),
                                    position='0 0 0', position_x=0., position_y=0., **values))


def add_furniture(floor):
    for name, model, x, z, degrees in FURNITURE:
        name = f'{ROOM} {name}'
        existing = m_named('gltfs', name)
        if existing and not existing.category:
            gallery.save('gltfs', dict(category='furniture'), str(existing.pk))
        elif not existing:
            # The floor's local Y points to world -Z.
            gallery.save('gltfs', dict(name=name, description='Simple model; size and position estimated from photos',
                wall=str(floor.pk), gltf_url=MODEL_URL + model + '.glb', default_rotation='90 0 0', position=f'{x} {-z} 0',
                position_x=float(x), position_y=float(-z), position_z=0., rotation_z=float(degrees), category='furniture',
                # Chairs and stools get moved in the real room, so visitors must not move their copies.
                movement='linked' if model in ('office-chair', 'stool') else 'fixed'))


def m_named(resource, name):
    return gallery.model_for(resource).objects(name=name).first()


def setup(settings, scan=None, furniture=False):
    url = store_scan(settings, Path(scan)) if scan else None
    wall_designs.import_defaults(settings)
    room = m.Room.objects(name=ROOM).first() or gallery.save('rooms', dict(
        name=ROOM, description='Shared space for the lab displays and headsets',
        boundary_min_x=-3.5, boundary_max_x=3.5, boundary_min_y=0., boundary_max_y=3.,
        boundary_min_z=-3.5, boundary_max_z=3.5))
    if not m.LocationPreset.objects(room=room).first():
        gallery.save('locations', dict(name='Entrance', room=str(room.pk), position_x=-2., position_y=1.6,
                                       position_z=3., rotation_y=-25., is_default=True))
    walls = {}
    for name, position, rotation, width, height, depth, color, preset in DISPLAYS:
        wall = m.Wall.objects(name=name).first()
        if wall is None:
            wall = gallery.save('walls', dict(name=name, description='Size and position estimated from photos',
                room=str(room.pk), position=position, rotation=rotation, width=width, height=height,
                depth=depth, color=color))
            if preset:
                config = wall_designs.collection('presets').find_one({'source_key': preset})['config']
                config['state']['interactive'] = True
                wall_designs.apply(str(wall.pk), dict(expected_revision=0, config=config))
        walls[name] = wall
    if url:
        set_scan(walls['N5 XR Studio floor'], url)
    if furniture:
        add_furniture(walls['N5 XR Studio floor'])
    return room, walls


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--scan', metavar='FILE', help='scan file: ' + ' '.join(sorted(MODELS | SPLATS)))
    parser.add_argument('--furniture', action='store_true', help='add the simple furniture models')
    options = parser.parse_args()
    settings = Settings()
    connect_database(settings)
    try:
        room, walls = setup(settings, options.scan, options.furniture)
        print(f'Room: /room?room_id={room.pk}')
        for name, wall in walls.items():
            print(f'{name}: /wall?wall_id={wall.pk}')
    finally:
        disconnect_database()
