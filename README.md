# GeoGuessr Round Saver

A Chrome extension that adds **+ Save to JSON** to completed Duels round cards. It saves No Move and Turbo rounds to one local map-making.app export and NMPZ rounds to another. Classic `/results/...` pages get a labeled round list in the extension panel.

## Install (no build tools required)

1. If using the ZIP, extract it to a permanent folder first.
2. Open `chrome://extensions` in Chrome.
3. Turn on **Developer mode** at the top right.
4. Click **Load unpacked** and select the `geoguessr-round-saver` folder containing `manifest.json`.
5. Click the extension in Chrome's Extensions menu to open its setup page.
6. Click **Choose existing file**, select the export for that mode, and allow editing. Repeat for the other mode with a different file. Files with no extension work. Alternatively, click **Create new map**.
7. Reload any already-open GeoGuessr summary page.

## Use

Your previously selected map is used for No Move / Turbo. Connect a second file for NMPZ. Games with other or unidentified movement modes cannot be saved.

Finish a game and open its summary. Click **+ Save to JSON** next to any round. A **Saved** message means the write completed. **Already in JSON** means that panorama is already present. You can close the setup tab after selecting the file.

The saved location is the actual panorama, with its starting heading, pitch, and zoom, rather than a player's guess or the camera's replay position. Import the resulting JSON manually into map-making.app. The extension does not upload anything automatically.

If a save times out while reading the map or Chrome asks for permission again, open **Map files** and click **Reconnect** for that mode. Select the existing JSON again, allow editing, and wait for the connected location count before retrying the round.

## Data handling

- Uses Chrome's File System Access API; no native program or blanket disk access is needed.
- Keeps the selected file handle in extension-local IndexedDB. Only your selected file can be edited.
- Preserves existing locations, tags, map name, and other fields. JSON whitespace is reformatted on write.
- Supports `{ "name": "My map", "customCoordinates": [...] }` and bare location arrays.
- Decodes GeoGuessr's hex-encoded panorama IDs. A duplicate must have exactly equal numeric latitude and longitude and, when both IDs are present, the same panorama ID. No coordinate rounding or tolerance is applied. Matching IDs at different coordinates and distinct panoramas at the same coordinates are retained.
- New locations have empty tags. Existing tags are never changed.
- Rereads the file before every update and serializes writes across tabs. Avoid editing the same file in another program during a save; simultaneous external writes cannot be fully locked out.
- Before each addition, stores the exact previous file contents locally. **Download last backup** exports that recovery copy. Only the most recent backup is retained; removing the extension removes it.
- Invalid JSON, invalid coordinates, denied permission, or backup failure prevents the write.
- Network access is limited to GeoGuessr's own game endpoints, using your existing signed-in session. No analytics or third-party services.

## Supported pages and limitations

- Duels: `/duels/GAME_ID/summary` and `/team-duels/GAME_ID/summary`.
- Classic: `/results/GAME_ID`, with buttons in a floating labeled round list.
- Live games, Battle Royale, challenge leaderboards, and replay-only pages are not supported.
- If GeoGuessr changes its layout, the labeled round list serves as a fallback. If its private API changes, the extension may need an update.
- Current Duels endpoint and its flattened round structure were verified in JavaScript bundled with the supplied saved page. Legacy Duels responses with nested panorama data are also supported.
- Automated checks cover sample-file preservation, file-write failure cases, and button injection/messages on the supplied HTML in a mocked browser session. A signed-in live GeoGuessr game and the native file-permission dialog were not end-to-end tested.

## Troubleshooting

- **No buttons:** reload after installing, ensure you are on a supported completed summary route, and look for the Round Saver panel near the bottom of the page.
- **HTTP error:** sign in to GeoGuessr, reload the page, then click Reload rounds. The game must be accessible to your account.
- **File access needs approval:** reconnect from the setup page; saving is never reported as successful until the file stream has closed.
- **Invalid map:** choose a map-making.app JSON export with a `customCoordinates` array. The filename extension itself does not matter.

## Technical reference

Manifest V3, plain JavaScript, no dependencies or build step. The extension service worker performs fetching and file writes. A Web Lock serializes destination changes and appends.

Chrome's File System Access API: https://developer.chrome.com/docs/capabilities/web-apis/file-system-access

Persistent file permissions: https://developer.chrome.com/blog/persistent-permissions-for-the-file-system-access-api
