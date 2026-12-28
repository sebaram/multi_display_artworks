"""A saved artwork change reaches the room and the display showing its wall."""
import sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock

import anyio
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'scripts'))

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
