"""Visitors move 'movable' objects. Moves stay in memory, so a room returns to its saved layout once everyone has left."""
import asyncio
import time

from bson import ObjectId

from ..models import Wall
from ..services import gallery
from .server import payload, presence_room, room_id
from .wall_displays import channel
from .wall_interactions import finite


def movable_area(room, element):
    """Wall and half size a visitor may move this object in, or None when they may not move it."""
    for slug in gallery.ELEMENTS.values():
        document = gallery.model_for(slug).objects(pk=element, movement='movable').first()
        if document:
            # Parent lists, not the child's reverse link, are authoritative for membership.
            wall = Wall.objects(**{slug: document}).first()
            if wall and str(wall.room.pk) == room:
                return str(wall.pk), wall.width / 2, wall.height / 2
    return None


class ObjectMoves:
    def __init__(self, realtime):
        self.realtime = realtime
        self.rooms = {}    # room -> element -> move
        self.areas = {}    # room -> element -> movable_area
        self.senders = {}  # sid -> [tokens, time, lock]
        realtime.on('object.move')(self.move)
        realtime.on('objects.reset')(self.reset)

    def state(self, room, wall=None):
        moves = [move for move in self.rooms.get(room, {}).values() if wall in (None, move['wall_id'])]
        return dict(room_id=room, moves=moves, **({'wall_id': wall} if wall else {}))

    def saved(self, room, element):
        """An administrator's save is the new set place, and may change who can move the object."""
        self.rooms.get(room, {}).pop(element, None)
        self.areas.get(room, {}).pop(element, None)

    async def clear(self, room):
        self.areas.pop(room, None)
        moved = self.rooms.pop(room, {})
        if not moved:
            return
        sio = self.realtime.sio
        await sio.emit('objects.state', self.state(room), room=presence_room(room))
        for wall in {move['wall_id'] for move in moved.values()}:
            await sio.emit('objects.state', self.state(room, wall), room=channel(wall))

    async def reset(self, sid, data):
        room = room_id(data)
        if self.realtime.get_room_visitor(sid, room):
            await self.clear(room)

    async def move(self, sid, data):
        rt, data = self.realtime, payload(data)
        room, element = room_id(data), data.get('element_id')
        x, y = data.get('position_x'), data.get('position_y')
        if (not rt.get_room_visitor(sid, room) or not isinstance(element, str) or not ObjectId.is_valid(element)
                or not finite(x) or not finite(y)):
            return
        now = time.monotonic()
        sender = self.senders.setdefault(sid, [10., now, asyncio.Lock()])
        sender[0], sender[1] = min(10., sender[0] + (now - sender[1]) * 30), now
        if sender[0] < 1:
            return
        sender[0] -= 1
        async with sender[2]:  # Keep one person's moves in order while the first one waits for the database.
            area = self.areas.get(room, {}).get(element) or await rt.database_call(movable_area, room, element)
            if not rt.get_room_visitor(sid, room):
                return
            if area is None:
                await rt.sio.emit('objects.state', self.state(room), to=sid)
                return
            self.areas.setdefault(room, {})[element] = area
            wall, half_width, half_height = area
            move = dict(room_id=room, wall_id=wall, element_id=element,
                        position_x=max(-half_width, min(half_width, x)), position_y=max(-half_height, min(half_height, y)))
            self.rooms.setdefault(room, {})[element] = move
            await rt.broadcast('object.moved', move, room_id=room, skip_sid=sid)
