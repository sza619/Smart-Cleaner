package expo.modules.devicestorage

import android.app.usage.StorageStatsManager
import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.Process
import android.os.StatFs
import android.os.storage.StorageManager
import android.provider.MediaStore
import org.json.JSONArray
import org.json.JSONObject

/** Read-only questions about the media library and storage, answered straight from the system. */
internal object MediaTools {
  /**
   * Which folder each photo and video is in, as JSON: [{ name, images: [ids], videos: [ids] }],
   * biggest folder first. Ids only, so it stays small for libraries with tens of thousands of items.
   */
  fun folders(context: Context): String {
    class Folder(val name: String) {
      val images = JSONArray()
      val videos = JSONArray()
    }
    val folders = LinkedHashMap<String, Folder>()
    for (video in booleanArrayOf(false, true)) {
      val uri = if (video) MediaStore.Video.Media.EXTERNAL_CONTENT_URI else MediaStore.Images.Media.EXTERNAL_CONTENT_URI
      val cols = arrayOf(
        MediaStore.MediaColumns._ID,
        MediaStore.Images.ImageColumns.BUCKET_ID,
        MediaStore.Images.ImageColumns.BUCKET_DISPLAY_NAME,
      )
      context.contentResolver.query(uri, cols, null, null, null)?.use { c ->
        while (c.moveToNext()) {
          val f = folders.getOrPut(c.getString(1) ?: "") { Folder(c.getString(2) ?: "Internal storage") }
          (if (video) f.videos else f.images).put(c.getLong(0))
        }
      }
    }
    val out = JSONArray()
    for (f in folders.values.sortedByDescending { it.images.length() + it.videos.length() }) {
      out.put(JSONObject().put("name", f.name).put("images", f.images).put("videos", f.videos))
    }
    return out.toString()
  }

  private fun sum(context: Context, uri: Uri, where: String? = null, args: Array<String>? = null): Long {
    var total = 0L
    try {
      context.contentResolver.query(uri, arrayOf(MediaStore.MediaColumns.SIZE), where, args, null)?.use { c ->
        while (c.moveToNext()) total += c.getLong(0)
      }
    } catch (ignored: Exception) {
      // No access to this kind.
    }
    return total
  }

  /** Bytes used per category. `apps` is -1 without usage access. */
  fun storage(context: Context, usageAccess: Boolean): Map<String, Any?> {
    var total = 0L
    var free = 0L
    var apps = -1L
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      try {
        val stats = context.getSystemService(StorageStatsManager::class.java)
        total = stats.getTotalBytes(StorageManager.UUID_DEFAULT)
        free = stats.getFreeBytes(StorageManager.UUID_DEFAULT)
        if (usageAccess) {
          val s = stats.queryStatsForUser(StorageManager.UUID_DEFAULT, Process.myUserHandle())
          apps = s.appBytes + s.dataBytes
        }
      } catch (ignored: Exception) {}
    }
    if (total <= 0) {
      val fs = StatFs(Environment.getDataDirectory().absolutePath)
      total = fs.totalBytes
      free = fs.availableBytes
    }
    val files = MediaStore.Files.getContentUri("external")
    @Suppress("DEPRECATION")
    val data = MediaStore.Files.FileColumns.DATA
    val root = Environment.getExternalStorageDirectory().absolutePath
    // Photos and videos in Downloads are counted as photos and videos.
    val downloads = sum(
      context, files,
      "$data LIKE ? AND ${MediaStore.Files.FileColumns.MEDIA_TYPE} NOT IN (1, 2, 3)",
      arrayOf("$root/${Environment.DIRECTORY_DOWNLOADS}/%")
    )
    return mapOf(
      "total" to total.toDouble(),
      "free" to free.toDouble(),
      "photos" to sum(context, MediaStore.Images.Media.EXTERNAL_CONTENT_URI).toDouble(),
      "videos" to sum(context, MediaStore.Video.Media.EXTERNAL_CONTENT_URI).toDouble(),
      "audio" to sum(context, MediaStore.Audio.Media.EXTERNAL_CONTENT_URI).toDouble(),
      "downloads" to downloads.toDouble(),
      "apps" to apps.toDouble(),
    )
  }
}
