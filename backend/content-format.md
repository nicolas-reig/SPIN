# Content format

SPIN stores floors and shared models in `Assets/` and exhibit metadata, posts, photos, and links in `Exponate/`. The paths come from [the installation configuration](../README.md#usage). Names inside these roots are case sensitive.

## Assets and exhibit folders

This is an example layout, rather than a required set of exhibits:

```text
digitaltwin/
├── WebApp/
├── Assets/
│   ├── Floors/
│   │   ├── .floors.json
│   │   ├── -1/
│   │   │   └── model.glb
│   │   └── 0/
│   │       └── model.glb
│   └── HardwareModels/
│       ├── Display.glb
│       └── LED Wall.glb
└── Exponate/
    ├── Atrium Wall/
    │   ├── .exhibit.json
    │   ├── Posts/
    │   │   └── Lea 05_10_2026 09.30.md
    │   ├── Photos/
    │   │   └── Lea 05_10_2026 09.30.jpg
    │   └── Links/
    │       └── Wartungsanleitung.url
    └── Spare Displays/
        └── Posts/
            └── Alex 06_10_2026 14.10.md
```

The app recognizes these optional JSON metadata files:

| File | Purpose |
| --- | --- |
| [`Assets/Floors/.floors.json`](#floor-metadata-floorsjson) | Floor names in each language and optional default camera views. |
| [`Assets/HardwareModels/.hardware.json`](#hardware-library) | Shared picker usage scores and optional thumbnail rotations. |
| [`Exponate/<exhibit name>/.exhibit.json`](#exhibit-metadata-exhibitjson) | One exhibit's identity, relationships, placement, status, hardware, camera presets and last structural editor. |

Posts, photos and links have their own file formats. The leading dot is part of each metadata filename. Enable hidden-file visibility in your file manager if needed.

### Assets: floors and shared hardware

#### Floor folders

Each direct child folder of `Assets/Floors/` represents a floor. Its name must be an integer in canonical form: `-2`, `-1`, `0`, `1`, `2`, and so on. Use `0`, not `+0` or `00`; use `1`, not `+1` or `01`. Names such as `EG`, `OG1` or `Basement` do not create floors. The app orders floors numerically.

Put the floor's 3D building model at **`Floors/<number>/model.glb`**. That filename is fixed. An integer folder is discovered even without a model; add `model.glb` to give it building geometry. Adding an entry to `.floors.json` alone does not create a floor.

The 2D view shows the floor model from above, with outlines and shading based on estimated material thickness and surface height. To compare styles, add `map2d=height` to the app URL for outlines and surface height, or `map2d=shaded` for the original lighting. Use `map2d=thickness` to return to the thickness view. These styles use the same model and north-up framing.

Floor placement is baked into the exported model. There is no supported floor `transform` field in `.floors.json`. The floor model and hardware library are maintained through files, rather than edited or uploaded in the app.

#### Floor metadata: `.floors.json`

This single file sits directly inside `Assets/Floors/`. Each key is an existing floor folder's number, written as a JSON string.

For names alone:

```json
{
    "-1": {
        "de": "UG",
        "en": "Basement"
    },
    "0": {
        "de": "EG",
        "en": "Ground floor"
    },
    "1": {
        "de": "OG1"
    }
}
```

In this example, floor `1` displays as `OG1` in German and `1` in English. A missing, empty or whitespace-only name falls back to the floor number **in that language**; it does not borrow the other language's name. Without `.floors.json`, all floors use their numbers.

Each floor entry accepts these fields:

| Field | Meaning | If omitted |
| --- | --- | --- |
| `de` | German display name. | The floor number. |
| `en` | English display name. | The floor number. |
| `views` | Optional `3D` camera preset; see [saved views](#saved-3d-views). | Automatic framing. |
| `lastEditedBy` | A name retained for compatibility with older floor metadata. Current app saves do not edit floors or update this field. | Empty. |

The reader also accepts a single string as an entry, such as `"0": "EG"`, and uses it for both languages. Use the object form above when maintaining bilingual names or saved views.

A floor entry with a default 3D view looks like this:

```json
{
    "0": {
        "de": "EG",
        "en": "Ground floor",
        "views": {
            "3D": {
                "position": [24, 22, 32],
                "target": [0, 0, 0],
                "span": 18
            }
        }
    }
}
```

#### Procedural walls

SPIN saves authored walls in `Assets/Floors/<floor>/walls.svg`. Each direct SVG `path` is one wall. Its `id` identifies the wall and its `title` contains the instance name. The `d` attribute uses absolute `M`, `L`, `C`, and closing `Z` commands and stores the centerline in world X/Z metres. The path is extruded vertically from Y=0. The `data-height` and `data-thickness` values are in metres. New walls default to 2.58441 m high and 0.2 m thick.

The `data-doors` attribute is an array of `[start, end]` intervals expressed as fractions of centerline length. Each interval opens the full wall thickness from Y=0 up to 1.83719 m or the wall top, whichever is lower. The SVG root records the last editor in `data-last-edited-by`. The signed structure save commits floor walls and exhibit changes together. The service account needs write access to the floor folder to save a wall. Floors without a walls file remain editable.

#### Hardware library

Place reusable hardware models directly inside **`Assets/HardwareModels/`**, for example `Display.glb`, `LED Wall.glb` or `Speaker.glb`. The filename without `.glb` becomes the library name. Subfolders are not scanned.

Use self-contained **binary glTF 2.0 (`.glb`)** files containing meshes. External buffers, external textures and required glTF extensions are rejected. `.gltf` and `.blend` files are not loaded; you may keep source files alongside the exported models.

Export at the intended size, with one world unit representing one metre and Y as the vertical axis. The model's origin defines its saved placement. Editing uses the geometry center as a temporary rotation and scale pivot, including models exported away from their origin. The source geometry is unchanged. The app replaces imported mesh materials with its own floor, status and selection materials, so original model colors and textures do not control their appearance.

The map and hardware picker thumbnails recalculate mesh normals with a **30° smoothing threshold**. Faces meeting below that angle shade smoothly together, and sharper edges retain a visible crease. The source GLB files keep their exported normals.

To turn a thumbnail, add the exact GLB filename and a numeric `thumbnailRotationY` in degrees to `Assets/HardwareModels/.hardware.json`. The angle rotates the thumbnail model around its Y axis. Map placement continues to come from the exhibit metadata.

```json
{
  "Display.glb": {
    "thumbnailRotationY": 180
  }
}
```

SPIN creates or updates this file when an editor adds or replaces hardware. It preserves the configured rotation and records a `usage` object with a score and the time of the last choice in Unix milliseconds. The add and replace pickers share this ranking across browsers, with scores halving every 14 days. The PHP service needs write access to the hardware folder to update the file. The picker can still use the catalog when the folder is read-only.

Exhibits instance these shared files. Several exhibits can use the same file, and one exhibit can contain several instances of it. Renaming or removing a hardware file also affects every exhibit that references that path.

### Exhibit folders

Every valid direct child folder of `Exponate/` becomes an exhibit, and **its folder name is its exhibit name**. There is no separate name or ID to enter in metadata. Renaming the folder changes its identity in the app and any saved links that select it by name.

To organize exhibits in the list, use an optional prefix such as `Pic-Station 5`. The first hyphen separates the group `Pic` from the rest of the name. The list keeps the full exhibit name and uses the group for sections and filters.

In edit mode, the pencil beside the exhibit title changes its name. The folder is renamed only after the signed Save; posts, photos and documentation links move with it. Until then, the change can be undone or canceled. Names must be unique, including capitalization differences.

Choose **Archive** on a selected exhibit in the edit sidebar. On signed Save, SPIN moves the original exhibit folder and all of its files into `Exponate/Archive/`. Undo and Cancel remain available before saving. SPIN reserves the name `Archive` regardless of capitalization. If an archived folder already has that name, move or rename the archived copy before saving again. To restore an exhibit, move its folder directly back into `Exponate/`.

Shift-click exhibits in edit mode to select several, then choose **Join** in the inspector. Choose which exhibit to keep; its name, status and default views are retained. Hardware keeps its placement, and the other exhibits' posts, photos, links and additional files move into the retained folder only after the signed Save. The other exhibit folders are then removed. Undo and Cancel remain available before saving.

Colliding dated filenames advance to the next available minute, keeping the usual naming format. Duplicate documentation titles receive ` (2)`, ` (3)` and so on before `.url`. Relative file references in Markdown are updated when files move or change name. Exhibit relationships merge into the retained exhibit. Incoming relationships follow its ID, and duplicate or self-links are removed. Finish or discard the selected exhibits' unfinished browser drafts before joining. Hardware on different floors cannot be joined; transformations that would deform hardware through uneven shared scales are also rejected.

An exhibit can contain:

| Item | Contents |
| --- | --- |
| `.exhibit.json` | Stable identity, exhibit relationships, and optional placement and status metadata. |
| `Posts/` | Markdown posts. |
| `Photos/` | Photos referenced from the Markdown posts. |
| `Links/` | Windows `.url` documentation shortcuts. |
| `properties.json` | Optional name/value pairs for the Properties card. |

These subfolders can be absent or empty. Create a folder directly in the exhibits root to add an unplaced exhibit. Its directory name is its title. SPIN assigns an ID on first read and creates `.exhibit.json` if needed. Posts and documentation shortcuts are available immediately, with status **Ok**, no assigned floor and no hardware by default. The service account needs write access to assign IDs.

Edit names and values directly in the Properties card. Enter a name to enable its value field. The first letter of a new or edited name is capitalized on save. Use **+** to save changes and add a blank row at the bottom. Press Enter in a value field to save and add a blank row directly below it. Changes also save when you leave the card. Clearing either field removes an existing row when the change saves. Drag a row by its handle, or focus the handle and use the Up or Down arrow key. Press Escape to discard unsaved changes.

The Properties card at the top of Documentation reads `properties.json` from the exhibit folder. The file is a UTF-8 JSON array and the card follows its order. Each entry must have a nonblank string `name` (up to 32 Unicode characters) and `value` (up to 64). Names are unique regardless of capitalization. Use `[]` for an empty card. When joining exhibits with separate properties files, the retained folder uses `properties.json` and colliding files follow the normal numbered rename rule.

```json
[
    { "name": "Serial number", "value": "DS-0042" },
    { "name": "Service interval", "value": "6 months" }
]
```

Use valid UTF-8 names compatible with Windows: avoid `<>:"/\|?*`, control characters (including DEL), surrounding whitespace, names starting with a dot, names ending in a dot, and reserved names such as `CON` or `NUL`. Names are limited to 160 UTF-8 bytes, including a file's extension when applicable. The reader skips noncanonical names rather than silently trimming them into a different path. Text entered through the app is still trimmed before a new name is validated. Avoid names that differ only in capitalization so the same dataset can be moved between operating systems.

#### Exhibit metadata: `.exhibit.json`

This file belongs **inside each exhibit folder**. A minimal placed exhibit can use:

```json
{
    "floor": 0,
    "models": [
        {
            "model": "HardwareModels/LED Wall.glb"
        }
    ]
}
```

This places one instance at the origin, with no rotation or scaling, and defaults its status to Ok. Adjust the placement to suit the building. The model path is relative to the configured **Assets root**, uses `/` separators and must match an existing library filename, including its capitalization.

The full supported structure is:

```json
{
    "floor": 0,
    "status": "ok",
    "transform": {
        "position": [4, 0, -6],
        "rotation": [0, 90, 0],
        "scale": [1, 1, 1]
    },
    "models": [
        {
            "model": "HardwareModels/LED Wall.glb",
            "transform": {
                "position": [0, 0, 0],
                "rotation": [0, 0, 0],
                "scale": [1, 1, 1]
            }
        },
        {
            "model": "HardwareModels/Display.glb",
            "transform": {
                "position": [2, 0, 0],
                "rotation": [0, 0, 0],
                "scale": [1, 1, 1]
            }
        }
    ],
    "views": {
        "3D": {
            "position": [12, 8, 6],
            "target": [4, 1, -6],
            "span": 5
        }
    },
    "lastEditedBy": "Lea"
}
```

| Field | Meaning | If omitted |
| --- | --- | --- |
| `id` | Stable exhibit ID, stored as 32 lowercase hexadecimal characters. Keep it when renaming or moving the folder. Leave it out when copying a folder as a new exhibit. | SPIN assigns and stores a new unique ID. |
| `linkedExhibits` | Outgoing relationships, each with a destination `targetId` and an optional `description`. | No exhibit relationships. |
| `floor` | An existing floor number. Use a JSON integer, or `null` for no assignment. | No assigned floor. A reference to a missing floor also becomes unassigned. |
| `status` | `ok`, `problem` or `retired`; see the table below. | Ok. Unrecognized values also fall back to Ok. |
| `transform` | Shared placement applied to the whole exhibit. | Identity: no movement or rotation, scale 1. |
| `models` | Hardware instances, each with a `model` path, optional `transform`, and optional `name` (up to 160 UTF-8 bytes). An omitted or empty name uses the library label. The name applies only to that instance. | No hardware. |
| `views` | Optional `3D` camera preset. | Automatic framing of the exhibit's hardware. |
| `automaticFocus` | App-generated 3D focus direction and its placement fingerprint. | The browser calculates the direction the first time it needs it. |
| `lastEditedBy` | The name from the last signed structural Save in edit mode. It is a single attribution, not a history. Status changes do not update it. | Empty. |
| `createdAt` | Creation time in ISO 8601 format, recorded by the server when the app creates an exhibit. | Unknown age. Deleting the exhibit requires confirmation. |

Exhibit deletion is staged in edit mode and applied with the signed Save. An exhibit older than ten minutes, with an unknown creation time, or containing posts or links requires a warning confirmation. Saving removes its entire folder, including photos and other files. Undo or Cancel can restore a staged deletion before Save.

| Stored status | German label | English label |
| --- | --- | --- |
| `ok` | Ok | Ok |
| `problem` | In Bearbeitung | In progress |
| `retired` | Außer Betrieb | Out of service |

There is no stored `placed` flag. The app derives map placement from an existing floor assignment and at least one recognized hardware instance. A floor assignment alone does not put an exhibit on the map. Missing model references and instances with invalid transforms are skipped when reading; this can leave an exhibit unplaced. App saves require a floor for hardware instances and allow at most 100 instances per exhibit.

#### Placement: shared and per instance

Every transform has the same three arrays, in **`[x, y, z]`** order:

| Field | Units | Meaning |
| --- | --- | --- |
| `position` | Metres | X and Z lie on the floor plane; Y is height. |
| `rotation` | Degrees | Euler rotation about the X, Y and Z axes, using XYZ order. |
| `scale` | Multipliers | `[1, 1, 1]` keeps the exported size; `[2, 2, 2]` doubles it. |

The exhibit's `transform` moves, rotates and scales the entire group. Each instance's transform is **local to that group**, not another world placement. In the full example, the Display is two metres along the group's local X axis; the group's 90° rotation also rotates that offset. The original transforms inside the GLB remain part of the model.

When supplying a transform, include all three arrays, each with exactly three finite numbers. Position and rotation components must lie between `-100000` and `100000`; scale components must be between `-1000` and `1000`, inclusive. Negative values mirror an axis; zero flattens it. Hardware inside a zero-scaled exhibit cannot be transformed in world space until its parent scale is restored through the numeric fields. Operations that would introduce shear are rejected without changing any selected object. A missing instance transform uses identity. An invalid shared transform falls back to identity when reading, but an invalid instance transform causes that instance to be skipped. Invalid transforms cannot be saved through the app.

Transform components and saved-camera positions, targets and spans use **at most six decimal places** throughout inspector values, edit history, drafts, API responses and saved metadata. Values are rounded to the nearest millionth, with exact halves rounded away from zero. Unneeded trailing zeros and negative zero are omitted. The limit applies to whole exhibits and individual hardware. A saved camera must still have distinct position and target after rounding and a span of at least `0.000001`.

#### Transform controls in edit mode

Select an exhibit in the list or select specific hardware in the map or inspector. Use the placement fields or the Move, Rotate, and Scale tools to edit the selection. Press **G**, **R**, or **S** for a preview, **Enter** to confirm, or **Esc** to cancel. The toolbar switches between Local and Global axes and controls snapping. Each confirmed transform can be undone before the signed Save.

Placement edits stop at the world XZ plane (`Y = 0`). The editor uses the lowest point of the selected geometry and lifts the selection together when needed.

#### Saved 3D views

Floors and exhibits use the same `views` format. Supply a **`3D`** preset or leave it automatic by omitting the preset or using `"views": {}`. The 2D map always recenters automatically with north up. Each preset contains only `position`, `target` and `span`; the key already identifies the camera type, so no `mode` field is needed.

Older files using `three` are read as `3D`, with the current key taking precedence. Existing `2D` or `top` values remain in the data for compatibility. The map uses automatic 2D framing.

| Preset field | Meaning |
| --- | --- |
| `position` | Camera location in world coordinates, as `[x, y, z]` in metres. |
| `target` | World point the camera looks at and orbits around. |
| `span` | Positive framing value. Apparent size depends on camera distance and perspective. |

`position` and `target` must be different, and each must contain three finite numbers with absolute values at most `100000`. `span` must be greater than zero and at most `100000`. Camera positions and targets are world coordinates; they are **not** transformed with an exhibit when its hardware moves.

The map camera stays at or above world `Y = 0`, including when opening a saved view.

The app ignores invalid individual presets and uses automatic framing instead. Selecting an exhibit that is outside the visible map uses its preset for the current mode, or calculates a view from its hardware if none is saved. The Focus control uses the same presets. Floor framing uses its saved view when available, otherwise the building bounds.

In edit mode, **Focus** frames the selected hardware or exhibits. Saved views take priority for a single whole exhibit. Component and multiple selections use automatic framing.

When a signed Save changes an exhibit's placement, the app records the automatic 3D viewing direction as `automaticFocus`. This field contains a `direction` vector and a `placement` fingerprint based on the floor, hardware models, and their transforms. Leave it out when writing metadata by hand. The app ignores it if the placement or referenced model files change. The camera fits the cached direction to the space available in the viewport, and a manually saved 3D preset still takes priority.

The app reads `name` from the exhibit folder and calculates revision hashes and content tags while reading files. The fields `name`, `floorId`, `placed`, `revision`, `structureRevision` and `contentTag` belong to the API response. Structural saves rewrite `.exhibit.json` with the supported fields listed above.

#### Exhibit relationships

Use **Documentation → Linked exhibits** to manage a source exhibit's outgoing relationships. SPIN stores them in the source folder's `.exhibit.json`:

```json
{
    "linkedExhibits": [
        {"targetId": "e21d792bdeda229c0aa6b0bd3d955bec", "description": "Related interactive display"}
    ]
}
```

A destination's ID stays the same when its folder is renamed, so existing relationships keep working. Relationships can point to exhibits on other floors or to unplaced exhibits. The map highlights a relationship when both exhibits are placed on the current floor. SPIN treats URLs in posts and documentation as ordinary links. If a target is removed, its relationship remains available to edit or delete from the source.

### Posts, photos and documentation links

#### Markdown posts: `Posts/`

Save each post as a UTF-8 Markdown file named:

```text
<author> DD_MM_YYYY HH.MM.md
```

For example, `Lea 05_10_2026 09.30.md` means Lea posted on 5 October 2026 at 09:30. The filename provides the author and creation date; there is no JSON sidecar or Markdown front matter to maintain. Dates and times in filenames use leading zeros and the Europe/Berlin timezone. The interface displays dates as `5/10/2026`.

Posts are sorted by the date in their filenames, newest first. Changing that date changes their displayed date and ordering. When the app encounters a filename collision for the same author, it chooses the next free minute, advancing the date too if necessary. It does not append a random suffix. When adding posts manually, choose an unused filename yourself. Other filename formats are supported for older data; use the format above for new files. Files with an unrecognized name or a body larger than 100,000 bytes are not shown.

A post's body can contain headings, bold, italics, lists, links and photos, for example:

```markdown
## Wartung abgeschlossen

Das Display wurde gereinigt und die **Helligkeit** geprüft.

1. Bild geprüft.
2. Verkabelung kontrolliert.

![Display nach der Wartung](../Photos/Lea%2005_10_2026%2009.30.jpg)
```

An edit through the app retains the filename and replaces the body, adding a final comment such as `<!-- edited by Alex -->`. That comment identifies the latest editor; the file's modification time supplies the edit date. It is not a version history.

Deleting a post through the app retains its file but replaces its entire contents with:

```text
deleted by Alex
```

The app recognizes that exact form, with the actual signer's name and no brackets, as a deleted post. Original author and creation date remain in the filename. You can use the same marker when maintaining files manually. Removing the file altogether removes the post without retaining that attribution.

#### Photos: `Photos/`

Store JPEG, PNG or WebP photos in the **same exhibit's** `Photos/` folder. Link to them from posts using `../Photos/<filename>`. Encode spaces as `%20` and other special characters as URL escapes, as in the example above. Use a simple filename without `..`. External image URLs and paths outside that exhibit's `Photos/` folder are not rendered as post photos.

App uploads use the same author/date/minute naming convention as posts, with the appropriate image extension. Manually added photos can use any valid filename; the date convention is not required for the photo itself. Renaming a photo requires updating every Markdown reference to it. Deleting a post does not delete its photos, so remove unused files separately after checking that no other post references them.

#### Documentation shortcuts: `Links/`

Each link is a Windows-compatible **`.url` file**, named after its title. For example, `Wartungsanleitung.url` contains:

```ini
[InternetShortcut]
URL=https://nas.example.org/atrium/wartungsanleitung.pdf
Comment=Anleitung für Reinigung und Wartung.
```

`URL` is required; `Comment` is the optional description shown in the app. Keep the description on one line. No signature, date or extra JSON file is needed. Save as UTF-8; Windows UTF-16LE files with a byte-order mark are also read. App-created files use Windows line endings.

Titles must be unique within an exhibit, including when compared without regard to capitalization. Use the same valid filename rules as exhibit folders. Links are displayed alphabetically by title. Renaming the file changes its title; removing it removes the link. Files larger than 5,000 bytes, malformed shortcuts and invalid URLs are skipped.

HTTP/HTTPS URLs, file and NAS links, and application deep links are supported. A valid domain or IP address without a scheme is interpreted as HTTP: `nas.example.org/manual.pdf` becomes `http://nas.example.org/manual.pdf`. For a single-label intranet host, supply the scheme explicitly, such as `http://nas/manual.pdf`. Deep links need their scheme, such as `smb://nas.example.org/manuals` or `myapp://open/item`. Spaces in URLs must be encoded; embedded credentials and script/data schemes are rejected. Opening a file or application link still depends on the browser and the receiving computer having permission and a suitable handler.

The shortcut stores only a destination, not a copy of its document. The target can remain on a NAS, intranet server or external website.

### Maintaining the folders by hand

Save JSON as UTF-8 using double quotes, without comments or trailing commas. Invalid JSON in either metadata file prevents the dataset from loading; a missing file is safe and uses the defaults described above. Only the documented metadata files are read—adding another JSON file does not register new content. Symbolic links are not supported for content roots or recognized content files and folders.

Changes to posts, links and metadata are normally picked up within about 15 seconds while the app is visible and idle. Refreshing pauses during active editing, so finish or cancel the current edit before expecting external changes to appear. Reload the page after replacing a GLB to ensure the newly exported model is loaded.

When editing files outside the app, avoid saving over the same exhibit at the same time as someone saving in the app. App saves are serialized and check for conflicting changes, but a text editor does not participate in that locking. For metadata updates, saving to a temporary file and then renaming it over the original avoids exposing half-written JSON. Keep backups of both content roots; there is no separate journal or version history to recover removed content.
