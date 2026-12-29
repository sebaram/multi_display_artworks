"""A saved artwork change reaches the room and the display showing its wall."""
import sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock

import anyio
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'scripts'))
STATIC = Path(__file__).resolve().parents[1] / 'metamuseum/static'

@pytest.mark.parametrize('name', ['lab scan.ply', 'lab.glb'])
def test_lab_room_is_repeatable_and_edits_are_announced(client, database, settings, tmp_path, name):
    from metamuseum import models as m
    from metamuseum.api.admin import announce_element
    from setup_lab_room import setup
    source = tmp_path / name
    source.write_bytes(b'scan')
    media = tmp_path / 'media'
    media.mkdir()
    settings = settings.model_copy(update={'media_root': media})
    room, walls = setup(settings)
    m.Wall.objects(pk=walls['N5 XR Studio TV'].pk).update(set__position='-1 1.5 -2.7')
    setup(settings, source)
    room, walls = setup(settings, source)
    assert (media / 'scans' / name).read_bytes() == b'scan'
    assert m.Wall.objects(room=room).count() == 5
    assert walls['N5 XR Studio TV'].position == '-1 1.5 -2.7'
    resource, model = ('splats', m.GaussianSplat) if name.endswith('ply') else ('gltfs', m.GLTFmodel)
    scan = model.objects.get(name='N5 XR Studio scan')
    broadcast = AsyncMock()
    request = SimpleNamespace(app=SimpleNamespace(state=SimpleNamespace(realtime=SimpleNamespace(broadcast=broadcast))))
    client.portal.call(anyio.to_thread.run_sync, announce_element, request, resource, str(scan.pk))
    (event, data), kwargs = broadcast.await_args
    assert event == 'element.updated' and kwargs == {'room_id': str(room.pk)}
    assert data['wall_id'] == data['element']['wall'] == str(walls['N5 XR Studio floor'].pk)
    assert data['element']['id'] == str(scan.pk)


def test_unsupported_scan_type_is_refused():
    from setup_lab_room import scan_resource
    with pytest.raises(SystemExit):
        scan_resource('lab.usdz')


def test_furniture_uses_shipped_models_and_keeps_moved_pieces(client, database, settings):
    from metamuseum import models as m
    from setup_lab_room import FURNITURE, setup
    setup(settings, furniture=True)
    chair = m.GLTFmodel.objects.get(name='N5 XR Studio chair 1')
    assert (chair.category, chair.movement) == ('furniture', 'linked')
    m.GLTFmodel.objects(pk=chair.pk).update(set__position_x=0.)
    # An older room has no categories yet; one an administrator chose stays.
    m.GLTFmodel.objects(name='N5 XR Studio bin').update(unset__category=1)
    m.GLTFmodel.objects(name='N5 XR Studio shelf').update(set__category='artwork')
    setup(settings, furniture=True)
    pieces = m.GLTFmodel.objects(name__startswith='N5 XR Studio ')
    assert pieces.count() == len(FURNITURE)
    assert m.GLTFmodel.objects.get(pk=chair.pk).position_x == 0
    assert m.GLTFmodel.objects.get(name='N5 XR Studio bin').category == 'furniture'
    assert m.GLTFmodel.objects.get(name='N5 XR Studio shelf').category == 'artwork'
    for piece in pieces:
        assert (STATIC / piece.gltf_url.removeprefix('/static/')).read_bytes()[:4] == b'glTF'


def test_minimap_places_furniture_and_side_walls_where_the_scene_does(client, database, settings):
    from metamuseum.services import gallery
    from setup_lab_room import FURNITURE, setup
    room, _ = setup(settings, furniture=True)
    room.reload()
    pieces = {e['name']: e for wall in gallery.scene(room)['wallList'] for e in wall['elements']}
    for name, _, x, z, _ in FURNITURE:
        piece = pieces['N5 XR Studio ' + name]
        assert (piece['world_x'], piece['world_z']) == pytest.approx((x, z))
    # Same case as localToWorld: a wall turned -90 degrees runs its local +X towards world +Z.
    side = dict(position='3 1 0', rotation='0 -90 0')
    assert gallery.floor_plan_point(side, 1, 0) == pytest.approx((3, 1))
