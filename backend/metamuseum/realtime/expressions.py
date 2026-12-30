"""Relay a visitor's expression (emoji, face, gesture, optional short voice clip). Nothing is stored."""
import struct
import time
import unicodedata

from .server import payload, room_id

FACES = {'none', 'smile', 'laugh', 'surprise', 'sad', 'angry'}
GESTURES = {'none', 'wave', 'clap', 'thumbsup', 'cheer'}
VOICE_RATE = 16000
MAX_VOICE = VOICE_RATE * 2 * 3  # Three seconds of 16-bit mono samples.


def valid_emoji(value):
    # Shown above the avatar in everyone's room, so it must not carry written messages.
    # Every emoji starts with a symbol; skin tones, joiners and variation selectors may only follow one.
    return (isinstance(value, str) and 0 < len(value) <= 16 and unicodedata.category(value[0]) == 'So'
            and all(unicodedata.category(c) in ('So', 'Sk') or c in '\u200d\ufe0f' for c in value))


def valid_voice(value):
    """Only the plain WAV our own recorder writes, so no other file can be relayed."""
    if not isinstance(value, bytes):
        return False
    size = len(value) - 44
    return 0 < size <= MAX_VOICE and size % 2 == 0 and value[:44] == struct.pack(
        '<4sI4s4sIHHIIHH4sI', b'RIFF', size + 36, b'WAVE', b'fmt ', 16, 1, 1, VOICE_RATE, VOICE_RATE * 2, 2, 16, b'data', size)


class Expressions:
    def __init__(self, realtime):
        self.sent = {}  # sid -> (last expression, last voice clip)
        self.room_voice = {}  # room -> last voice clip, so many senders cannot flood one room

        @realtime.on('expression')
        async def expression(sid, data):
            data = payload(data)
            room = room_id(data)
            identity = realtime.get_room_visitor(sid, room)
            emoji, face, gesture = (data.get(key, default) for key, default in
                                    [('expression', None), ('face', 'none'), ('gesture', 'none')])
            if (not identity or not valid_emoji(emoji) or not isinstance(face, str) or face not in FACES
                    or not isinstance(gesture, str) or gesture not in GESTURES):
                return
            now = time.monotonic()
            last, last_voice = self.sent.get(sid, (float('-inf'), float('-inf')))
            if now - last < .3:
                return
            message = {'userId': identity.visitor_id, 'expression': emoji, 'face': face, 'gesture': gesture, 'room_id': room}
            voice = data.get('voice')
            if (realtime.voice.enabled.get(room) and now - last_voice >= 2
                    and now - self.room_voice.get(room, float('-inf')) >= .5 and valid_voice(voice)):
                message['voice'] = voice
                last_voice = self.room_voice[room] = now
            self.sent[sid] = now, last_voice
            await realtime.broadcast('expression', message, room_id=room, skip_sid=sid)
            return {'voice': 'voice' in message}
