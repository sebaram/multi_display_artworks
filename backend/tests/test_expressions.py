"""An expression reaches the room checked; its voice clip only while the administrator allows voice."""
import asyncio
import struct

import pytest

from fixtures.realtime import live_realtime, peer, wait_event


def wav(samples=1600, rate=16000):
    size = samples * 2
    return struct.pack('<4sI4s4sIHHIIHH4sI', b'RIFF', size + 36, b'WAVE', b'fmt ', 16, 1, 1, rate, rate * 2, 2, 16, b'data', size) + bytes(size)


def test_only_emoji_and_our_own_short_wav_are_accepted():
    from metamuseum.realtime.expressions import valid_emoji, valid_voice
    assert all(map(valid_emoji, ['😊', '👍🏽', '❤️', '👨‍👩‍👧', '🇰🇷', '✨']))
    assert not any(map(valid_emoji, ['', 'hi', '안녕', '😊 hi', '<b>', '😊' * 17, '\u200d', '\ufe0f', '\u202e😊', None, 3]))
    assert valid_voice(wav()) and valid_voice(wav(48000))
    assert not any(map(valid_voice, [wav(48001), wav(0), wav(rate=48000), wav()[:-1], b'OggS' + bytes(100), 'text', None]))


@pytest.mark.asyncio
async def test_expression_relay_checks_input_and_follows_the_room_voice_switch(live_realtime, monkeypatch):
    server, rt, room = live_realtime, live_realtime.app.state.realtime, live_realtime.rooms[0]
    first, _ = await peer(server)
    second, seen = await peer(server)
    outsider, _ = await peer(server)
    for client in (first, second):
        await client.call('join_position_room', {'room_id': room})
    base = {'room_id': room, 'expression': '👋', 'face': 'smile', 'gesture': 'wave'}

    await outsider.call('expression', base)
    for bad in ({'expression': 'hello'}, {'face': 'x'}, {'gesture': ['wave']}):
        await first.call('expression', base | bad)
    assert await first.call('expression', base | {'voice': wav(), 'extra': 1}) == {'voice': False}
    got = await wait_event(seen, 'expression')  # The first one to arrive is the first valid one.
    assert got == base | {'userId': got['userId']}  # Voice is off in this room, so the clip was dropped.

    rt.voice.enabled[room] = True
    await first.call('expression', base)  # Too soon after the last one.
    await asyncio.sleep(.35)
    assert await first.call('expression', base | {'expression': '🎉', 'voice': wav()}) == {'voice': True}
    got = await wait_event(seen, 'expression')
    assert (got['expression'], got['voice']) == ('🎉', wav())
    await asyncio.sleep(.35)
    await first.call('expression', {'room_id': room, 'expression': '😊', 'voice': wav()})  # An older tab; and clips are spaced out.
    got = await wait_event(seen, 'expression')
    assert (got['expression'], got['face'], got['gesture'], 'voice' in got) == ('😊', 'none', 'none', False)

    # Two visitors talking over each other: the room carries one clip at a time. A slow visitor is skipped.
    await asyncio.sleep(1.7)
    clip = base | {'voice': wav()}
    assert [await first.call('expression', clip), await second.call('expression', clip)] == [{'voice': True}, {'voice': False}]
    await wait_event(seen, 'expression')
    queue = rt.sio.eio.sockets[rt.sio.manager.eio_sid_from_sid(second.get_sid(), '/')].queue
    monkeypatch.setattr(queue, 'qsize', lambda: 9)
    await asyncio.sleep(.35)
    assert await first.call('expression', base) == {'voice': False}
    with pytest.raises(TimeoutError):
        await wait_event(seen, 'expression')
