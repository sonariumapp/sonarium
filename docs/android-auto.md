# android auto

android auto and car head units talk to `SonariumMediaService` through a
Media3 `MediaLibrarySession` (`androidx.media3.session.MediaLibraryService`).
the same service owns the normal notification, lock screen, widget and
bluetooth transport. there is one session per service instance, one
notification id (`4242`) and one notification channel, so car bindings never
create a second player or duplicate the notification.

## browse tree

root (`sonarium.root`) children are built from the library snapshot pushed by
the webview:

- `Queue` (`sonarium.queue`) - always present. shows the pushed `queue` list
  when the webview owns the queue, else the native ExoPlayer queue, else the
  current mirrored track (`sonarium.current`).
- `Favorites` (`sonarium.favorites`) - only when non-empty.
- `Playlists` (`sonarium.playlists`) - only when at least one playlist has
  tracks. each playlist is a folder (`sonarium.playlist:<id>`).
- `Library` (`sonarium.library`) - only when non-empty.

track items use media id `sonarium.item:<id>` and carry title, artist, album,
album artist, artwork uri (validated by `safeArtworkUri`) and optionally a
resolved stream url. the playback context (queue, favorites, playlist id,
library, all) travels in the media metadata extras key
`sonarium.auto.context`, so selecting a track plays the list it came from
instead of jumping into an unrelated list.

search runs across queue, favorites, playlists and library, deduplicated by
item id. results are paged with the same page size clamp as folders
(50 default, 200 max). unknown parent ids and unknown items return
`RESULT_ERROR_BAD_VALUE`; subscribe to an unknown parent is rejected.
the library snapshot is in-memory; a service stop/restart in the same process
keeps the last snapshot so the car can still browse without the webview.

## media privacy shield

the media privacy shield is on by default. while it is on,
`SonariumMediaService` rejects Android Auto library browsing/search/resumption
and reports generic playback metadata (no track/artist/album/artwork), though
transport controls still work. turn the shield off in Preferences -> Privacy
to show track details and browse queue/favorites/playlists/library in the car.
untrusted packages are always rejected from the Media3 session regardless of
the shield setting.

## playback

- when the webview is attached (`actionListener != null`), selecting a track
  emits an `auto-play` event with `itemId`, `context`, `playlistId`,
  `positionMs` through the existing native event channel. the webview resolves
  the highest-quality stream, rewrites its queue and pushes the normal
  queue/source state back. this keeps the js queue as the source of truth and
  preserves shuffle/repeat, lossless resolution and metadata/lyrics.
- when no webview is attached (car started the service headlessly, or the
  activity was destroyed), the service falls back to the resolved urls in the
  selected context list and starts ExoPlayer with that list. items without a
  resolved url are skipped before the selection; an unresolved selected item
  reports `unsupported_source` instead of playing a different track.
  next/previous on the session advance the native queue only in that headless
  mode; with the webview attached they still go through the js queue.
- the selected item's metadata is applied immediately on a native browse start
  (playlist-changed transitions are otherwise ignored so queue tail updates do
  not wipe metadata), and native auto-advance keeps album artist, artwork,
  widget state and next/previous command availability current.
- single-track `playbackSetSource`/`playbackSetQueue` paths keep working; the
  mirror player exposes the same play/pause/seek/stop commands and forwards
  them to ExoPlayer in native mode or the webview on the default path.
- `onPlaybackResumption` returns the native queue when present, else playable
  items from the pushed queue/library, else fails the future so the system
  does not start an empty session.

## library push (webview patch required)

the bridge already exposes `window.SonariumAndroid.playbackSetLibrary(json)` in
both github and foss flavors; the webview does not call it yet. the accepted
json is:

```json
{
  "queue": [
    {"id": "queue-item-id", "title": "", "artist": "", "album": "",
     "albumArtist": "", "artworkUrl": "", "url": "https://..."}
  ],
  "favorites": [ /* same item shape */ ],
  "playlists": [
    {"id": "playlist-id", "title": "Road trip", "items": [ /* item shape */ ]}
  ],
  "library": [ /* same item shape */ ]
}
```

a bare array is still accepted and treated as `library` (1.0.9 shape).
`url` is optional and must be a stream url the native path accepts (loopback
proxy / local stream / public https); invalid urls are dropped.

required ts work (owned by the main agent):

1. in `packages/player/src/services/androidMediaBridge.ts` build a library
   snapshot from `useQueueStore`, `useFavoritesStore`, `usePlaylistStore` and
   the local library provider, resolve urls for the current track plus
   lookahead using the same helpers as `nativeQueue.ts`, and call
   `window.SonariumAndroid.playbackSetLibrary(JSON.stringify(snapshot))` on
   init and whenever those stores change (debounced; skip while the bridge is
   absent).
2. pick stable item ids shared with the `auto-play` handler: queue item ids
   for `queue`, favorite track ids for `favorites`, playlist track ids for
   playlists, library track ids for `library`. the selected item id is what
   the car sends back.
3. handle the `auto-play` event in `NativeSound.tsx` (or a small companion in
   `androidMediaBridge.ts` registered on `__NUCLEAR_NATIVE_PLAYBACK__`):
   look up `itemId` in the matching list (`context`, `playlistId`), set the
   queue to that list (or jump to the existing queue item for
   `context = "queue"`), seek to `positionMs / 1000` when > 0 and start
   playback. `itemId` is never interpolated into a js action string.
4. keep `queue` in the snapshot full enough for car browsing; the resolved
   urls for the current/lookahead items are what the headless fallback uses.

## bridge and manifest

- `SonariumAndroidBridge.playbackSetLibrary` already forwards to
  `SonariumMediaService.setLibrary` in both flavors. no bridge method change
  is required for the schema above.
- `AndroidManifest.xml` already declares the service with
  `foregroundServiceType="mediaPlayback"`, `exported="true"` and the
  `androidx.media3.session.MediaLibraryService` +
  `android.media.browse.MediaBrowserService` intent filters, plus the
  `com.google.android.gms.car.application` meta-data pointing at
  `automotive_app_desc.xml` (`uses name="media"`). no manifest change is
  required.
- `MainActivity` forwards `actionListener` and `eventListener` to the webview;
  no change is required once the ts handler accepts `auto-play`.

## limits / not verified on hardware

- the library and queue snapshots are in-memory; process death drops them
  until the app pushes again (cold start restores the js queue paused).
- headless playback can only play urls the webview already resolved; stream
  expiry/refresh needs the webview attached (event path).
- no physical android auto or car head-unit test has been run yet; only pure
  kotlin unit tests for the browse/search/selection model and prior host
  compile checks cover this code.
