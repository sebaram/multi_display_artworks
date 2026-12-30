# Avatar expressions

**Why:** visitors could not tell what the two old buttons did, the emoji never appeared in the 3D view, and only a smile was recognised.

**What a visitor gets**
- **Express** (😀): eight presets, own expressions, and "Create".
- **Webcam** (📷): says what it does and that video stays on the device before it starts; then a small preview names what it recognised, with an off button. It sends the matching preset.
- Others see an emoji above the head, and on the four human avatars a face and arm movement. Other avatars show the emoji and play the voice.
- A first-visit hint, and a short confirmation of everything sent.

**Decisions**
- One message: `expression {room_id, expression, face, gesture, voice?}`. Old tabs that send only the emoji still work.
- Gestures move the owner's own avatar pose, so others receive them like any other movement. A hand held by a real controller always wins.
- Voice is a 16 kHz mono WAV of at most three seconds. The server checks that exact form, relays it only while the room's voice chat is on, and stores nothing. A visitor hears clips only with the room's sound on or after joining the voice chat; otherwise a note tells them one arrived. Clips are spaced out per visitor and per room, and a visitor with a slow connection is skipped. Own expressions live in the browser they were made in (at most eight).
- The sender sees "sent" only after the server confirms it. Recording a clip mutes a live voice chat until it is done.
- MediaPipe Tasks Vision is pinned to 0.10.35: 1.x reports usage to Google. It runs in a worker so the 3D view keeps its frame rate.

**Not built:** choosing expressions inside VR (raising a hand still waves; the webcam turns off on entering), keeping an expression for a visitor whose avatar has not appeared yet, acting out an expression on the webcam to record it, sharing own expressions between browsers or visitors, mirroring the face continuously.
