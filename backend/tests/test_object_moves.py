"""Visitors move only 'movable' objects, everyone sees it, and the room resets once they have all left."""
import sys
from pathlib import Path

import pytest

from fixtures.realtime import live_realtime, peer, wait_event

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'scripts'))


@pytest.mark.asyncio
async def test_visitor_moves_are_checked_shared_and_reset_when_everyone_left(live_realtime, settings):
    from starlette.concurrency import run_in_threadpool
    from metamuseum import models as m
    from metamuseum.services import gallery
    from setup_lab_room import setup
    server, rt = live_realtime, live_realtime.app.state.realtime
    room, walls = await run_in_threadpool(lambda: setup(settings, furniture=True))
    room, floor = str(room.pk), str(walls['N5 XR Studio floor'].pk)

    def piece(name, **values):
        document = m.GLTFmodel.objects.get(name='N5 XR Studio ' + name)
        if values:
            gallery.save('gltfs', values, str(document.pk))
            document.reload()
        return document
    chair = await run_in_threadpool(piece, 'chair 1')
    virtual = str((await run_in_threadpool(lambda: piece('bin', movement='movable'))).pk)
    assert chair.movement == 'linked'

    first, a = await peer(server)
    second, b = await peer(server)
    display, d = await peer(server)
    await display.call('wall.watch', {'wall_id': floor})
    for client in (first, second):
        await client.call('join_position_room', {'room_id': room})
    for events in (a, b, d):
        assert (await wait_event(events, 'objects.state'))['moves'] == []

    async def move(client, element, x, y=0.):
        await client.call('object.move', dict(room_id=room, element_id=element, position_x=x, position_y=y))
    for x in ('1', None, float('nan')):
        await move(first, virtual, x)
    await move(display, virtual, 1.)  # Never joined as a visitor.
    await move(first, str(chair.pk), 1.)
    assert (await wait_event(a, 'objects.state'))['moves'] == []  # Refused: the sender is told the real state.
    assert not rt.moves.rooms

    await move(first, virtual, 99., -.5)
    expected = dict(room_id=room, wall_id=floor, element_id=virtual, position_x=3.5, position_y=-.5)
    assert await wait_event(b, 'object.moved') == expected
    assert await wait_event(d, 'object.moved') == expected
    late, c = await peer(server)
    await late.call('join_position_room', {'room_id': room})
    assert (await wait_event(c, 'objects.state'))['moves'] == [expected]

    await second.call('objects.reset', {'room_id': room})
    assert (await wait_event(a, 'objects.state'))['moves'] == []
    assert (await wait_event(d, 'objects.state'))['moves'] == []

    await move(first, virtual, 1.)
    await wait_event(d, 'object.moved')
    await first.disconnect()
    await second.disconnect()
    assert rt.moves.rooms[room]  # One visitor is still here.
    await late.disconnect()
    assert (await wait_event(d, 'objects.state'))['moves'] == []  # A display does not keep the room open.
    assert not rt.moves.rooms and not rt.moves.areas
    assert (await run_in_threadpool(piece, 'bin')).position_x == 1.3  # The saved layout never changed.


@pytest.mark.asyncio
async def test_saving_an_object_replaces_its_move_and_can_lock_it(live_realtime, settings):
    from starlette.concurrency import run_in_threadpool
    from metamuseum import models as m
    from metamuseum.services import gallery
    from setup_lab_room import setup
    rt = live_realtime.app.state.realtime
    room, walls = await run_in_threadpool(lambda: setup(settings, furniture=True))
    room = str(room.pk)

    def save(movement):
        document = m.GLTFmodel.objects.get(name='N5 XR Studio bin')
        return gallery.dto(gallery.save('gltfs', dict(movement=movement), str(document.pk)))
    element = (await run_in_threadpool(save, 'movable'))['id']
    client, events = await peer(live_realtime)
    await client.call('join_position_room', {'room_id': room})
    data = dict(room_id=room, element_id=element, position_x=0., position_y=0.)
    await client.call('object.move', data)
    assert rt.moves.rooms[room]
    saved = await run_in_threadpool(save, 'fixed')
    await rt.broadcast('element.updated', dict(room_id=room, wall_id=str(walls['N5 XR Studio floor'].pk), element=saved), room_id=room)
    await client.call('object.move', data)
    assert not rt.moves.rooms[room]
