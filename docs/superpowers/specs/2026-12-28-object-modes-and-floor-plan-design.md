# Object modes and floor plan

Date: 2026-12-28. Approved by the user the same day, with one addition: moved objects reset after everyone has left.

## Intent

The studio mixes real furniture and virtual things. A visitor must be able to move the virtual ones, never the virtual copy of a real chair. The minimap must show the room as it is now, not identical dots.

## Approaches considered

- **One mode per object** (picked): says who may move it, and leaves a place for tracked objects.
- A movable on/off switch: cannot tell a virtual object from a tracked one.
- AR markers: they locate the viewer, not objects.

## Object modes

`movement` on every artwork or model. Not set means fixed.

| Value | Moved by |
|---|---|
| `fixed` | Administrator, saved from the editor |
| `movable` | Anyone in the room, by dragging with mouse, touch or a headset controller |
| `linked` | Follows a real object. An administrator updates it by hand until a tracker exists |

- The saved position is the **set place**. Visitor moves are kept in server memory only and never change the saved layout.
- Moves go back to the set place when the last visitor leaves the room, when someone presses Reset, or when an administrator saves that object. Wall displays do not count as visitors.
- The server checks every move: sender is in the room, object is movable, position is inside its wall or floor, at most 30 a second.
- New visitors, reconnecting visitors and the matching `/wall` page receive the current places.
- A later tracker converts to room coordinates first and then updates `linked` objects through the same server-side path. No tracker code yet.

## Floor plan

- Same scale on both axes. Objects drawn from their real model outline, turned as in the room.
- Colour shows the mode. Displays and people are named; names drop the room's own name. Anything covering more than half the room (a scan) is left out.
- Reads the live scene, so moves and people appear as they happen.
- In the large map: click an object for its details, or the floor to go there.

## Also

- Dragging keeps hold of the point that was grabbed; before, the object jumped.
- In a room, one Share button (the one with the QR code).

## Not included

Turning objects by hand, moving between walls, moving displays, two people holding one object (the last move wins).

## Release note

An older release cannot read an object once `movement` or `category` has been saved on it, or a room once `thumbnail_url` has. Before rolling back past these changes, unset those fields.
