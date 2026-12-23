# Wallery

An online photo gallery you can walk through: a 3D museum in the browser. Visitors move through it in first person; you draw the rooms, hang the pictures, set the light and choose the music from a small admin panel.

Built with React, Three.js, Fastify and PostgreSQL. The museum itself carries whatever title you give it in the admin panel; a new one starts out as “Passersby”.

## Run it

You need Docker, nothing else.

```bash
docker compose up --build -d
```

- Museum: http://localhost:8080
- Admin panel: http://localhost:8080/admin, password `changeme`

A new museum has empty walls. Upload your photographs in the admin panel, or press **Try it with sample pictures** there to fill the rooms with drawn placeholders you can remove in one click.

## Settings

Everything has a default. To change something, copy the example file, edit it and run the command above again:

```bash
cp .env.example .env
```

| Variable | Default | Purpose |
| --- | --- | --- |
| `ADMIN_PASSWORD` | `changeme` | Admin password. Changing it signs everyone out. |
| `WEB_PORT` | `8080` | Port of the site |
| `WEB_BIND` | `127.0.0.1` | `0.0.0.0` lets other machines connect |
| `COOKIE_SECURE` | `false` | Set to `true` behind HTTPS |
| `SESSION_SECRET` | generated | Signs admin sessions |
| `MAX_UPLOAD_MB` | `80` | Largest photo accepted, up to 200 |
| `POSTGRES_*` | `museum` | Database credentials, used when the volume is first created |

**Before putting it online**, set your own `ADMIN_PASSWORD`, serve it over HTTPS through a reverse proxy, and set `COOKIE_SECURE=true`.

## Visiting

| | |
| --- | --- |
| Mouse | Look around. A quick flick turns further, and near the left or right edge of the window the view keeps turning. Dragging with the right button turns it too. |
| Click the floor | Walk to that spot, around whatever is in the way. Keep the button pressed to follow the cursor. |
| Touch | Drag to look around, tap the floor to walk |
| `W` `A` `S` `D` or arrows | Walk with the keys instead. Hold `Shift` to walk faster. |
| Click a photograph, or `E` when near | Step up to a photograph. The same again, or just walking, steps back. |
| Wheel and drag | Look closer, once in front of a photograph |
| `←` `→` | Next photograph along the wall |
| `M` | Map; click a room to go there |
| `N` | Music, footsteps and room sound |

The museum needs WebGL 2. Without it, visitors get a plain scrolling gallery of the same photographs.

## Drawing the rooms

A new museum comes with twelve rooms. **Floor plan** in the admin panel shows them from above, and everything in it can be changed, or cleared to start from one empty room.

- **Room**: drag from corner to corner. Drag a room to move it, or its handles to resize it; exact metres can be typed on the right. Rooms settle against each other at the thickness of a wall, and a new one gets its first door by itself.
- **Other shapes**: *Add a part* joins another rectangle to a room, for an L, a T, a U or a ring. Walls are always at right angles.
- **Door**: click a wall that two rooms share, then drag the door along it or set its width and height.
- **Wall** and **Bench** put free-standing walls and benches in a room. A wall can be set to appear only when the others are full.
- **Entrance**: drag the yellow arrow to choose where visitors arrive, and its dot to choose where they look. The exhibition's title goes on the wall they face.
- **Each room**, new or old, has everything about it on the right once you select it: name, photographs, size, ceiling, walls, light, music, frames and print size. These are in sections that open and close, and stay the way you leave them. Skylights are laid out to suit the room's shape.
- **Walls** are painted plaster (white, warm, light grey, charcoal, forest green, midnight blue or oxblood red), smooth or rough concrete, brick, white brick, travertine, oak, walnut or rusted steel. On dark walls and in dim light the lettering turns light by itself.
- **Light** is daylight, midday sun, overcast, dawn, golden hour, before a storm, blue hour, moonlight, spotlights only, street lamps, neon or darkroom, with its own brightness. Spotlights and street lamps shine on photographs, so an empty room keeps daylight. The photographs themselves always keep their own colours.
- **Music** is an MP3, M4A or OGG file with its own volume. It fades in as visitors enter and repeats while they stay.

Changes save as a draft that only you see. **Walk through it** opens the draft in 3D, and **Publish** shows it to visitors. Mistakes such as overlapping rooms or a blocked way are pointed out as you draw and have to be solved first. When a room is removed, its photographs return to *Automatic* and its music goes with it; the panel lists both before you confirm. Music files that no room has used for a day are deleted.

`Ctrl`/`Cmd` `Z` undoes, `Delete` removes what is selected, and the arrow keys nudge it.

A plan holds up to 60 rooms and 6000 m². The larger it is, the longer the rooms take to light when a visitor arrives.

## Hanging photographs

- **Upload** one or many files, or drop them onto a room. JPEG, PNG, WebP, TIFF and AVIF are accepted.
- **Rooms**: new photographs go to *Automatic*, where the museum picks a room and a wall. Drag one into a room to choose, and drag within a room to reorder. A room stays closed, and off the map, until something hangs in it. The way to a room with photographs is always open, and a room can be set to stay open while empty.
- **On the walls**: double-click a room on the floor plan, or press *Arrange on the walls* on the Photographs page, to see every wall of it as a visitor would. Drag pictures along a wall, to another wall, or up from the shelf below, which holds all the others. Drag a corner to change the size, or type exact metres on the right, where each picture can also have its own frame. A picture can be as large as the wall; *As large as possible* fills what is free of it. Pictures settle at eye level, in line with their neighbours and evenly spaced, and never overlap each other or a doorway.
- **By hand or by the museum**: until you move something, the museum arranges a room and rearranges it when photographs are added. Once you do, every picture in that room stays where it is, and only photographs you add yourself join them. *Let the museum arrange them* goes back.
- **Camera details** are read from each file. Type over a value, add a missing one, or untick it to leave it off the plaque. The file's own value is always kept.
- **Publish**: which room a photograph hangs in, and where, is part of the floor plan's draft, and so are photographs uploaded straight into a room. Titles, captions, hiding, deleting and uploads to *Automatic* reach visitors at once.
- **Hide** takes a photograph off the wall and keeps everything. **Delete** erases it, original included.
- **Wall texts** sets the exhibition's title and introduction.

Visitors only ever receive resized WebP copies with all metadata removed. GPS coordinates are never read, and originals are never served.

## Data and backups

Photographs and music live in the `wallery_photos` volume and the database in `wallery_database`. Both survive restarts and rebuilds; `docker compose down -v` erases them. Back up the two together:

```bash
docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB"' > museum.sql
```

```bash
docker compose cp backend:/data ./museum-photos
```

## Development

Live reload, still without installing Node:

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml up --build
```

Open http://localhost:5173. It uses the same volumes as the normal stack.

Tests and type checks, while that is running:

```bash
docker compose exec frontend sh -c "npm test && npm run typecheck"
```

```bash
docker run --rm -v "$PWD/backend:/app" -w /app node:22-bookworm-slim sh -c "npm ci && npm test && npm run typecheck"
```

```
backend/src/
  routes/          public, auth and admin endpoints
  images.ts        Sharp renditions: 480, 1280 and 3200 px WebP
  exif.ts          reads and tidies camera details
  plan.ts          the floor plan, with each room's photographs, light and music: storing, checking and publishing it
  original-plan.json   the rooms a new museum starts with
  music.ts         music files: accepting them, and clearing out unused ones
  photos.ts, settings.ts, db.ts, auth.ts, samples.ts
frontend/src/
  museum/plan.ts       works out the stored floor plan: walls, ways in, which rooms open
  museum/shape.ts      rooms made of several rectangles
  museum/hang.ts       decides where each photograph goes, and keeps the ones hung by hand in place
  museum/lighting/     light presets, and the bake when a visitor arrives
  museum/scene/        building, floor, frames, lettering
  museum/player/       walking, looking, focusing
  museum/textures/     loads sharper versions as you approach
  ui/                  title screen, plaque, map, fallback gallery
  admin/               admin panel
  admin/plan/          floor plan editor
  admin/walls/         arranging the photographs of a room on its walls
```

The scene, the map, the collisions and the hang all follow the stored plan; nothing about a particular room is written in the code.
