package com.sonarium.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class SonariumAutoBrowseTest {
  private val items = listOf(
    AutoBrowseItem(id = "a", title = "Alpha", artist = "One", album = "First"),
    AutoBrowseItem(id = "b", title = "Beta", artist = "Two", album = "Second"),
    AutoBrowseItem(id = "c", title = "Gamma", artist = "One", album = "Third"),
  )

  private val queueItems = listOf(
    AutoBrowseItem(id = "q1", title = "Queue one", artist = "Road"),
    AutoBrowseItem(id = "q2", title = "Queue two", artist = "Road"),
  )

  private val library = AutoLibrary(
    queue = queueItems,
    favorites = listOf(
      AutoBrowseItem(id = "f1", title = "Favorite one", artist = "One"),
    ),
    playlists = listOf(
      AutoPlaylist(
        id = "p1",
        title = "Drive",
        items = listOf(
          AutoBrowseItem(id = "p1a", title = "Highway", artist = "Two"),
          AutoBrowseItem(id = "f1", title = "Favorite one", artist = "One"),
        ),
      ),
      AutoPlaylist(id = "empty", title = "Empty", items = emptyList()),
    ),
    library = listOf(
      AutoBrowseItem(id = "l1", title = "Library one", artist = "Three"),
    ),
  )

  @Test
  fun mediaIdsRoundTrip() {
    val mediaId = SonariumAutoBrowse.itemMediaId("b")
    assertEquals("b", SonariumAutoBrowse.itemIdFromMediaId(mediaId))
    assertNull(SonariumAutoBrowse.itemIdFromMediaId("other"))
    assertNull(SonariumAutoBrowse.itemIdFromMediaId(null))
  }

  @Test
  fun playlistFolderIdsRoundTrip() {
    val folder = SonariumAutoBrowse.playlistFolderId("p1")
    assertEquals("p1", SonariumAutoBrowse.playlistIdFromFolderId(folder))
    assertNull(SonariumAutoBrowse.playlistIdFromFolderId(SonariumAutoBrowse.PLAYLISTS_ID))
    assertNull(SonariumAutoBrowse.playlistIdFromFolderId(null))
  }

  @Test
  fun playlistContextsRoundTrip() {
    val context = SonariumAutoBrowse.playlistContext("p1")
    assertEquals("p1", SonariumAutoBrowse.playlistIdFromContext(context))
    assertNull(SonariumAutoBrowse.playlistIdFromContext(SonariumAutoBrowse.CONTEXT_QUEUE))
    assertNull(SonariumAutoBrowse.playlistIdFromContext(null))
  }

  @Test
  fun pagesAndSearchesQueue() {
    assertEquals(listOf("a", "b"), SonariumAutoBrowse.page(items, 0, 2).map { it.id })
    assertEquals(listOf("c"), SonariumAutoBrowse.page(items, 1, 2).map { it.id })
    assertEquals(emptyList<AutoBrowseItem>(), SonariumAutoBrowse.page(items, 5, 2))
    assertEquals(emptyList<AutoBrowseItem>(), SonariumAutoBrowse.page(items, Int.MAX_VALUE, 2))
    assertEquals(listOf("a", "c"), SonariumAutoBrowse.search(items, "one").map { it.id })
    assertEquals(listOf("b"), SonariumAutoBrowse.search(items, "second").map { it.id })
    assertEquals(items, SonariumAutoBrowse.search(items, "  "))
  }

  @Test
  fun pagesGenericLists() {
    val playlists = listOf(1, 2, 3)
    assertEquals(listOf(1, 2), SonariumAutoBrowse.pageOf(playlists, 0, 2))
    assertEquals(listOf(3), SonariumAutoBrowse.pageOf(playlists, 1, 2))
    assertEquals(emptyList<Int>(), SonariumAutoBrowse.pageOf(playlists, 4, 2))
  }

  @Test
  fun findsStartIndexAmongPlayableItems() {
    val urls = listOf(null, "http://127.0.0.1:9100/stream/b", "http://127.0.0.1:9100/stream/c")
    assertEquals(0, SonariumAutoBrowse.startIndexFor(urls, "b", items))
    assertEquals(1, SonariumAutoBrowse.startIndexFor(urls, "c", items))
  }

  @Test
  fun activePlaylistsDropEmptyOnes() {
    assertEquals(listOf("p1"), SonariumAutoBrowse.activePlaylists(library).map { it.id })
  }

  @Test
  fun searchSourcesDeduplicateAcrossSections() {
    val sources = SonariumAutoBrowse.searchSources(library, queueItems)
    assertEquals(listOf("q1", "q2", "f1", "p1a", "l1"), sources.map { it.id })
    assertEquals(
      listOf("q1", "f1", "l1"),
      SonariumAutoBrowse.searchAll(library, queueItems, "one").map { it.id },
    )
  }

  @Test
  fun findsItemsAcrossSections() {
    assertEquals("q1", SonariumAutoBrowse.findItem(library, queueItems, "q1")?.id)
    assertEquals("f1", SonariumAutoBrowse.findItem(library, queueItems, "f1")?.id)
    assertEquals("p1a", SonariumAutoBrowse.findItem(library, queueItems, "p1a")?.id)
    assertEquals("l1", SonariumAutoBrowse.findItem(library, queueItems, "l1")?.id)
    assertNull(SonariumAutoBrowse.findItem(library, queueItems, "missing"))
  }

  @Test
  fun resolvesItemsForContext() {
    assertEquals(
      listOf("q1", "q2"),
      SonariumAutoBrowse.itemsForContext(library, queueItems, SonariumAutoBrowse.CONTEXT_QUEUE)
        .map { it.id },
    )
    assertEquals(
      listOf("p1a", "f1"),
      SonariumAutoBrowse.itemsForContext(
        library,
        queueItems,
        SonariumAutoBrowse.playlistContext("p1"),
      ).map { it.id },
    )
    assertEquals(
      listOf("l1"),
      SonariumAutoBrowse.itemsForContext(library, queueItems, SonariumAutoBrowse.CONTEXT_LIBRARY)
        .map { it.id },
    )
    assertEquals(
      listOf("q1", "q2", "f1", "p1a", "l1"),
      SonariumAutoBrowse.itemsForContext(library, queueItems, SonariumAutoBrowse.CONTEXT_ALL)
        .map { it.id },
    )
  }

  @Test
  fun playableWindowSkipsUnresolvedItemsBeforeSelection() {
    val list = listOf(
      AutoBrowseItem(id = "a", title = "Alpha", url = null),
      AutoBrowseItem(id = "b", title = "Beta", url = "http://127.0.0.1:9100/stream/b"),
      AutoBrowseItem(id = "c", title = "Gamma", url = "http://127.0.0.1:9100/stream/c"),
      AutoBrowseItem(id = "d", title = "Delta", url = null),
    )
    val window = SonariumAutoBrowse.playableWindow(list, "c")
    assertEquals(listOf("b", "c"), window?.items?.map { it.id })
    assertEquals(1, window?.startIndex)
  }

  @Test
  fun playableWindowRejectsUnresolvedSelection() {
    val list = listOf(
      AutoBrowseItem(id = "a", title = "Alpha", url = null),
      AutoBrowseItem(id = "b", title = "Beta", url = "http://127.0.0.1:9100/stream/b"),
    )
    assertNull(SonariumAutoBrowse.playableWindow(list, "a"))
    assertNull(SonariumAutoBrowse.playableWindow(list, "missing"))
  }
}
