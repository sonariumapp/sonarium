package com.sonarium.app

/**
 * Pure browse/search model for Android Auto and car head units. The media
 * service maps these entries to Media3 MediaItems and uses the same queue
 * snapshot that the WebView pushes for Sonarium's native playback path.
 *
 * Library JSON accepted by playbackSetLibrary (all keys optional):
 *   {
 *     "queue": [item...],
 *     "favorites": [item...],
 *     "playlists": [{"id": "p1", "title": "Road trip", "items": [item...]}],
 *     "library": [item...]
 *   }
 * A bare array is still accepted and treated as "library" for compatibility
 * with 1.0.9 pushes. Each item is {id, title, artist, album, albumArtist,
 * artworkUrl, url}.
 */
data class AutoBrowseItem(
  val id: String,
  val title: String = "",
  val artist: String = "",
  val album: String = "",
  val albumArtist: String = "",
  val artworkUrl: String = "",
  val url: String? = null,
)

data class AutoPlaylist(
  val id: String,
  val title: String = "",
  val items: List<AutoBrowseItem> = emptyList(),
)

data class AutoLibrary(
  val queue: List<AutoBrowseItem> = emptyList(),
  val favorites: List<AutoBrowseItem> = emptyList(),
  val playlists: List<AutoPlaylist> = emptyList(),
  val library: List<AutoBrowseItem> = emptyList(),
)

data class AutoPlayWindow(
  val items: List<AutoBrowseItem>,
  val startIndex: Int,
)

object SonariumAutoBrowse {
  const val ROOT_ID = "sonarium.root"
  const val ROOT_TITLE = "Sonarium"
  const val QUEUE_ID = "sonarium.queue"
  const val QUEUE_TITLE = "Queue"
  const val CURRENT_ID = "sonarium.current"
  const val FAVORITES_ID = "sonarium.favorites"
  const val FAVORITES_TITLE = "Favorites"
  const val PLAYLISTS_ID = "sonarium.playlists"
  const val PLAYLISTS_TITLE = "Playlists"
  const val LIBRARY_ID = "sonarium.library"
  const val LIBRARY_TITLE = "Library"
  private const val ITEM_PREFIX = "sonarium.item:"
  private const val PLAYLIST_PREFIX = "sonarium.playlist:"
  // Playback context travels with a browse MediaItem so selecting a track
  // plays the list it came from (favorites, a playlist, the whole library...).
  const val CONTEXT_QUEUE = "queue"
  const val CONTEXT_FAVORITES = "favorites"
  const val CONTEXT_LIBRARY = "library"
  const val CONTEXT_ALL = "all"
  private const val CONTEXT_PLAYLIST_PREFIX = "playlist:"
  const val DEFAULT_PAGE_SIZE = 50
  const val MAX_PAGE_SIZE = 200
  const val MAX_SEARCH_QUERY = 256

  fun itemMediaId(id: String): String = "$ITEM_PREFIX$id"

  fun itemIdFromMediaId(mediaId: String?): String? {
    if (mediaId == null || !mediaId.startsWith(ITEM_PREFIX)) return null
    return mediaId.removePrefix(ITEM_PREFIX).takeIf { it.isNotBlank() }
  }

  fun playlistFolderId(id: String): String = "$PLAYLIST_PREFIX$id"

  fun playlistIdFromFolderId(folderId: String?): String? {
    if (folderId == null || !folderId.startsWith(PLAYLIST_PREFIX)) return null
    return folderId.removePrefix(PLAYLIST_PREFIX).takeIf { it.isNotBlank() }
  }

  fun playlistContext(playlistId: String): String = "$CONTEXT_PLAYLIST_PREFIX$playlistId"

  fun playlistIdFromContext(context: String?): String? {
    if (context == null || !context.startsWith(CONTEXT_PLAYLIST_PREFIX)) return null
    return context.removePrefix(CONTEXT_PLAYLIST_PREFIX).takeIf { it.isNotBlank() }
  }

  fun page(
    items: List<AutoBrowseItem>,
    page: Int,
    pageSize: Int,
  ): List<AutoBrowseItem> {
    if (items.isEmpty()) return emptyList()
    val size = clampPageSize(pageSize)
    val startLong = page.coerceAtLeast(0).toLong() * size
    if (startLong >= items.size) return emptyList()
    val start = startLong.toInt()
    return items.subList(start, minOf(items.size, start + size))
  }

  fun <T> pageOf(
    items: List<T>,
    page: Int,
    pageSize: Int,
  ): List<T> {
    if (items.isEmpty()) return emptyList()
    val size = clampPageSize(pageSize)
    val start = page.coerceAtLeast(0) * size
    if (start >= items.size) return emptyList()
    return items.subList(start, minOf(items.size, start + size))
  }

  private fun clampPageSize(pageSize: Int): Int =
    when {
      pageSize <= 0 -> DEFAULT_PAGE_SIZE
      pageSize > MAX_PAGE_SIZE -> MAX_PAGE_SIZE
      else -> pageSize
    }

  fun search(
    items: List<AutoBrowseItem>,
    query: String,
    page: Int = 0,
    pageSize: Int = DEFAULT_PAGE_SIZE,
  ): List<AutoBrowseItem> {
    val needle = query.trim().lowercase().take(MAX_SEARCH_QUERY)
    if (needle.isEmpty()) return page(items, page, pageSize)
    val matches = items.filter { item ->
      item.title.lowercase().contains(needle) ||
        item.artist.lowercase().contains(needle) ||
        item.album.lowercase().contains(needle) ||
        item.albumArtist.lowercase().contains(needle)
    }
    return page(matches, page, pageSize)
  }

  /** Every item search can surface, deduplicated by id in browse order. */
  fun searchSources(library: AutoLibrary, queue: List<AutoBrowseItem>): List<AutoBrowseItem> {
    val seen = HashSet<String>()
    val result = mutableListOf<AutoBrowseItem>()
    fun addAll(items: List<AutoBrowseItem>) {
      for (item in items) {
        if (seen.add(item.id)) result.add(item)
      }
    }
    addAll(queue)
    addAll(library.favorites)
    for (playlist in library.playlists) addAll(playlist.items)
    addAll(library.library)
    return result
  }

  fun searchAll(
    library: AutoLibrary,
    queue: List<AutoBrowseItem>,
    query: String,
    page: Int = 0,
    pageSize: Int = DEFAULT_PAGE_SIZE,
  ): List<AutoBrowseItem> =
    search(searchSources(library, queue), query, page, pageSize)

  fun findItem(
    library: AutoLibrary,
    queue: List<AutoBrowseItem>,
    id: String,
  ): AutoBrowseItem? {
    if (id.isBlank()) return null
    queue.firstOrNull { it.id == id }?.let { return it }
    library.favorites.firstOrNull { it.id == id }?.let { return it }
    library.library.firstOrNull { it.id == id }?.let { return it }
    for (playlist in library.playlists) {
      playlist.items.firstOrNull { it.id == id }?.let { return it }
    }
    return null
  }

  fun activePlaylists(library: AutoLibrary): List<AutoPlaylist> =
    library.playlists.filter { it.items.isNotEmpty() }

  fun itemsForContext(
    library: AutoLibrary,
    queue: List<AutoBrowseItem>,
    context: String?,
  ): List<AutoBrowseItem> =
    when {
      context == CONTEXT_QUEUE -> queue
      context == CONTEXT_FAVORITES -> library.favorites
      context == CONTEXT_LIBRARY -> library.library
      context == CONTEXT_ALL -> searchSources(library, queue)
      else -> {
        val playlistId = playlistIdFromContext(context)
        playlistId?.let { id ->
          library.playlists.firstOrNull { it.id == id }?.items
        } ?: searchSources(library, queue)
      }
    }

  fun indexOfId(items: List<AutoBrowseItem>, itemId: String): Int =
    items.indexOfFirst { it.id == itemId }

  fun startIndexFor(urls: List<String?>, selectedId: String, items: List<AutoBrowseItem>): Int {
    val index = indexOfId(items, selectedId)
    if (index < 0) return 0
    var playable = 0
    for (i in 0 until index) {
      if (!urls.getOrNull(i).isNullOrBlank()) playable += 1
    }
    return playable
  }

  /**
   * The playable slice of [items] starting at [selectedId], for the headless
   * native fallback. Returns null when the selected item has no resolved url;
   * the service then reports unsupported_source instead of playing another
   * track the user did not select.
   */
  fun playableWindow(items: List<AutoBrowseItem>, selectedId: String): AutoPlayWindow? {
    val selectedIndex = indexOfId(items, selectedId)
    if (selectedIndex < 0) return null
    if (items[selectedIndex].url.isNullOrBlank()) return null
    var startIndex = 0
    val playable = mutableListOf<AutoBrowseItem>()
    for (i in items.indices) {
      val item = items[i]
      if (item.url.isNullOrBlank()) continue
      if (i < selectedIndex) startIndex += 1
      playable.add(item)
    }
    if (playable.getOrNull(startIndex)?.id != selectedId) return null
    return AutoPlayWindow(playable, startIndex)
  }
}
