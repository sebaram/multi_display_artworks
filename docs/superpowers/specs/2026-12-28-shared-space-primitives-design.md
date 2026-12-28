# N5 XR Studio: shared space

Date: 2026-12-28. Replaces the larger draft of the same day; the user asked to keep it simple and use scans.

## Intent

One shared space across TVs, walls and headsets, with people tracked and able to act on each. Not only a game engine. Cameras or other tracking come later and must fit in without ad hoc code.

## Approach

Use what the gallery already has instead of a new object system:

| Real thing | In the app |
|---|---|
| N5 XR Studio | A `Room`, in metres, origin at the floor centre |
| Each TV or wall | A `Wall` with its real position and size; its own `/wall?wall_id=` page runs on that screen |
| The room's appearance | One scan (Gaussian splat or GLB) placed on the floor |
| Movable things | More scans or models, added the same way |
| People | Existing visitor presence and headset pose |

Considered and dropped for now: a new primitive type with its own messages, and an external XR networking library. Both add a second system before the simple one has been used.

## Done

- `scripts/setup_lab_room.py` creates the room and displays and copies in a scan.
- Saved artwork changes reach the room and the matching wall page live (`element.updated`).
- Wall images no longer overlap themselves when quality drops.

Display sizes and positions are **estimates from photos** until measured.

## Room for later tracking

Rule for any tracking source (camera, depth sensor, phone, treadmill): convert to room coordinates at the edge, then publish through visitor presence, as headsets do. A sensor needs one stored thing: its position and rotation in the room, like a `Wall`. Nothing after that step may depend on the kind of sensor. No sensor code or endpoint exists yet.

## Next, one at a time

1. Real scan and measured displays.
2. Visitors, not only administrators, can move chosen objects, from the room page and headset controllers.
3. Touch input on a TV page.
4. Aligning a headset with the real room.
5. First camera or other tracking source.

## Checks

Two browsers and a wall page for each step, plus the real headset where one is involved. Emulated XR does not count as a device check.
