package expo.modules.devicestorage

import android.Manifest
import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.ExifInterface
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import kotlin.math.abs

/** One photo or video to compress. `id` is its content:// URI (the app's asset id). */
internal data class CompressItem(
  val id: String,
  val set: String,
  val bytes: Long,
  val video: Boolean,
  /** Photos: longest side. Videos: shortest side ("1080" for 1080p). */
  val maxSide: Int,
  val quality: Int,
  /** Videos only, bits per second. */
  val bitrate: Int,
  /** Keep the copy only if it's smaller than this share of the original. */
  val worthIt: Double,
) {
  companion object {
    fun from(o: JSONObject) = CompressItem(
      o.getString("id"),
      o.optString("set", ""),
      o.optLong("bytes", 0L),
      o.optBoolean("video", false),
      o.getInt("maxSide"),
      o.optInt("quality", 70),
      o.optInt("bitrate", 0),
      o.optDouble("worthIt", 0.9),
    )
  }
}

internal data class CompressProgress(
  val done: Int,
  val total: Int,
  val setsDone: Int,
  val sets: Int,
  val saved: Long,
  /** Copies saved so far; the rest of `done` was skipped or failed. */
  val compressed: Int,
  val current: String?,
  val currentSet: String?,
  val currentVideo: Boolean,
  /** 0..100 within the current item (videos). */
  val itemPercent: Int,
  val startedAt: Long,
  /** Items already done and the time when this run began or resumed, for the time left. */
  val runDone: Int,
  val runStartedAt: Long,
)

internal enum class JobEnd { DONE, CANCELLED, PAUSED }

/**
 * Re-encodes photos and videos one at a time (one bitmap in memory at once), so large batches
 * can't run the phone out of memory. Each compressed copy is saved next to the original, with the
 * original's EXIF (date, place, camera, orientation) and date taken, so it sorts in the same spot
 * in the gallery. Originals are not touched: the app moves them to its trash, from where they can
 * be restored until the user empties it.
 *
 * The queue and the position in it are on disk (see [JobStore]), and every finished item is
 * appended to a results file, so nothing is lost if the app is closed while this runs.
 */
internal class Compressor(
  private val context: Context,
  initial: List<CompressItem>,
  private val onProgress: (CompressProgress) -> Unit,
) {
  @Volatile var cancelled = false
  /** Set to stop after (or during) the current item and keep the rest for later. */
  @Volatile var pauseReason: String? = null

  private val queue = ArrayList(initial)
  private var closed = false
  private val stopping: Boolean get() = cancelled || pauseReason != null

  /** Adds work to a running job. False if it has just finished. */
  @Synchronized
  fun add(items: List<CompressItem>): Boolean {
    if (closed) return false
    // JobStore leaves out anything that's already waiting, so nothing gets two copies.
    queue.addAll(JobStore.append(context, items))
    return true
  }

  @Synchronized
  private fun next(index: Int): CompressItem? {
    val item = queue.getOrNull(index)
    if (item == null) closed = true
    return item
  }

  @Synchronized
  private fun close() {
    closed = true
  }

  @Synchronized
  private fun totals(): Pair<Int, Int> = queue.size to queue.mapTo(HashSet()) { it.set }.size

  fun run(): JobEnd {
    var state = JobStore.state(context).copy(paused = null)
    if (state.startedAt == 0L) state = state.copy(startedAt = System.currentTimeMillis())
    val runStartedAt = System.currentTimeMillis()
    val runDone = state.cursor
    var failures = 0
    var skipped = 0

    fun report(i: Int, item: CompressItem?, percent: Int = 0) {
      val (total, sets) = totals()
      val before = synchronized(this) { queue.take(i).mapTo(HashSet()) { it.set } }
      if (item != null) before.remove(item.set)
      onProgress(
        CompressProgress(
          i, total, before.size, sets, state.saved, state.compressed, item?.id, item?.set, item?.video == true, percent,
          state.startedAt, runDone, runStartedAt,
        )
      )
    }

    while (true) {
      val i = state.cursor
      if (cancelled) {
        close()
        WorkLog.add(context, "Stopped by the user at $i")
        return JobEnd.CANCELLED
      }
      val item = next(i) ?: break
      if (pauseReason == null && freeSpace() < MIN_FREE + item.bytes) pauseReason = "storage"
      pauseReason?.let { why ->
        close()
        JobStore.saveState(context, state.copy(attempts = 0, paused = why))
        WorkLog.add(context, "Paused at $i of ${totals().first}: $why, free ${BackgroundWork.formatBytes(freeSpace())}")
        return JobEnd.PAUSED
      }

      // Saved before the work starts: if the app dies on this item, the next run knows which one.
      state = state.copy(attempts = state.attempts + 1)
      JobStore.saveState(context, state)
      report(i, item)

      val result = if (state.attempts > MAX_ATTEMPTS) {
        WorkLog.add(context, "Item $i skipped: the app was closed $MAX_ATTEMPTS times while working on it")
        failed(item, "The app was closed while working on this one")
      } else {
        try {
          if (item.video) compressVideo(item) { p -> report(i, item, p) } else compressOne(item)
        } catch (e: VideoShrinker.Cancelled) {
          state = state.copy(attempts = 0)
          continue
        } catch (e: OutOfMemoryError) {
          System.gc()
          failed(item, "Out of memory")
        } catch (e: Exception) {
          failed(item, e.message ?: e.javaClass.simpleName)
        }
      }
      when (result.optString("status")) {
        "ok" -> state = state.copy(
          saved = state.saved + maxOf(0L, result.optLong("before") - result.optLong("after")),
          compressed = state.compressed + 1,
        )
        "skipped" -> skipped++
        else -> {
          failures++
          if (failures <= 20) {
            WorkLog.add(context, "Item $i failed (${if (item.video) "video" else "photo"}): ${result.optString("error")}")
          }
        }
      }
      appendResult(context, result)
      state = state.copy(cursor = i + 1, attempts = 0)
      JobStore.saveState(context, state)
      if ((i + 1) % 25 == 0) WorkLog.add(context, "${i + 1} of ${totals().first} done, ${WorkLog.memory()}")
    }
    report(state.cursor, null)
    WorkLog.add(
      context,
      "Finished ${state.cursor} items: $skipped skipped, $failures failed, saved ${BackgroundWork.formatBytes(state.saved)}"
    )
    return JobEnd.DONE
  }

  private fun compressOne(item: CompressItem): JSONObject {
    val resolver = context.contentResolver
    val source = Uri.parse(item.id)
    val meta = readMeta(source)
    val before = if (meta.size > 0) meta.size else item.bytes

    // Bounds first, then decode at the smallest power-of-two scale that still covers the target size.
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    val input = resolver.openInputStream(source) ?: return failed(item, "Can't open the photo")
    input.use { BitmapFactory.decodeStream(it, null, bounds) }
    val w = bounds.outWidth
    val h = bounds.outHeight
    if (w <= 0 || h <= 0) return failed(item, "Not a photo this phone can read")
    val longest = maxOf(w, h)
    var sample = 1
    while (longest / (sample * 2) >= item.maxSide) sample *= 2
    // 50 to 200 megapixel photos: a full decode would need up to 800 MB, enough for Android to
    // close the app. Going one step smaller costs a few pixels at most.
    while (w.toLong() / sample * (h.toLong() / sample) > MAX_DECODE_PIXELS) sample *= 2

    val decoded = resolver.openInputStream(source)?.use {
      BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = sample })
    } ?: return failed(item, "Can't decode the photo")

    var bitmap = decoded
    val dl = maxOf(decoded.width, decoded.height)
    if (dl > item.maxSide) {
      val scale = item.maxSide.toDouble() / dl
      val scaled = Bitmap.createScaledBitmap(decoded, (decoded.width * scale).toInt().coerceAtLeast(1), (decoded.height * scale).toInt().coerceAtLeast(1), true)
      if (scaled !== decoded) decoded.recycle()
      bitmap = scaled
    }
    val outW = bitmap.width
    val outH = bitmap.height

    val tmp = File(context.cacheDir, "compress-${System.nanoTime()}.jpg")
    try {
      FileOutputStream(tmp).use { bitmap.compress(Bitmap.CompressFormat.JPEG, item.quality, it) }
      bitmap.recycle()
      val after = tmp.length()
      if (after <= 0 || after >= before * item.worthIt) return skipped(item, before, after)
      copyExif(source, tmp, outW, outH)
      return save(item, tmp, meta, before, outW, outH)
    } finally {
      tmp.delete()
      if (!bitmap.isRecycled) bitmap.recycle()
    }
  }

  private fun compressVideo(item: CompressItem, onPercent: (Int) -> Unit): JSONObject {
    val source = Uri.parse(item.id)
    val meta = readMeta(source)
    val before = if (meta.size > 0) meta.size else item.bytes
    val shrinker = VideoShrinker(context)
    val info = try { shrinker.info(original(source), before) } catch (e: Exception) { shrinker.info(source, before) }
    if (info.width <= 0 || info.height <= 0) return failed(item, "Not a video this phone can read")
    // Already below the target: encoding it again would only lose quality.
    if (info.bitrate in 1..(item.bitrate * 1.15).toLong()) return skipped(item, before, before)
    val tmp = File(context.cacheDir, "compress-${System.nanoTime()}.mp4")
    try {
      shrinker.shrink(source, info, tmp, item.maxSide, item.bitrate, meta.dateTaken, { stopping }, onPercent)
      val after = tmp.length()
      if (after <= 0 || after >= before * item.worthIt) return skipped(item, before, after)
      // A cut-off result must never replace the original.
      val check = shrinker.info(Uri.fromFile(tmp), after)
      if (check.width <= 0 || abs(check.durationMs - info.durationMs) > maxOf(1500L, info.durationMs / 50)) {
        return failed(item, "The compressed video didn't match the original")
      }
      return save(item, tmp, meta, before, check.width, check.height)
    } finally {
      tmp.delete()
    }
  }

  private fun skipped(item: CompressItem, before: Long, after: Long) =
    JSONObject().put("id", item.id).put("status", "skipped").put("before", before).put("after", after)

  private fun save(item: CompressItem, tmp: File, meta: Meta, before: Long, w: Int, h: Int): JSONObject {
    val finalSize = tmp.length()
    val newUri = insert(tmp, meta, item.video)
    return JSONObject()
      .put("id", item.id)
      .put("status", "ok")
      .put("newId", newUri.toString())
      .put("before", before)
      .put("after", finalSize)
      .put("width", w)
      .put("height", h)
  }

  /**
   * Saves an already compressed JPEG (made elsewhere, e.g. a preview) as a copy of `sourceId`:
   * same folder, EXIF and date taken as the original. Returns the new photo's id.
   */
  fun saveCopy(sourceId: String, file: File): String {
    val source = Uri.parse(sourceId)
    val meta = readMeta(source)
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(file.absolutePath, bounds)
    copyExif(source, file, bounds.outWidth, bounds.outHeight)
    return insert(file, meta, video = false).toString()
  }

  private fun failed(item: CompressItem, why: String) = JSONObject().put("id", item.id).put("status", "failed").put("error", why)

  private class Meta(val name: String, val relativePath: String?, val dateTaken: Long, val size: Long)

  @Suppress("DEPRECATION")
  private fun readMeta(uri: Uri): Meta {
    val cols = ArrayList<String>()
    cols.add(MediaStore.MediaColumns.DISPLAY_NAME)
    cols.add(MediaStore.MediaColumns.SIZE)
    cols.add(MediaStore.Images.ImageColumns.DATE_TAKEN)
    cols.add(MediaStore.MediaColumns.DATE_MODIFIED)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) cols.add(MediaStore.MediaColumns.RELATIVE_PATH)
    var name = "IMG_${System.currentTimeMillis()}.jpg"
    var rel: String? = null
    var taken = 0L
    var size = 0L
    try {
      context.contentResolver.query(uri, cols.toTypedArray(), null, null, null)?.use { c ->
        if (c.moveToFirst()) {
          c.getString(0)?.let { name = it }
          size = c.getLong(1)
          taken = c.getLong(2)
          if (taken <= 0) taken = c.getLong(3) * 1000L
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) rel = c.getString(4)
        }
      }
    } catch (e: Exception) {
      // Fall back to defaults.
    }
    return Meta(name, rel, taken, size)
  }

  private fun copyExif(source: Uri, target: File, width: Int, height: Int) {
    try {
      val from = (try {
        context.contentResolver.openInputStream(original(source))
      } catch (e: Exception) {
        context.contentResolver.openInputStream(source)
      })?.use { ExifInterface(it) } ?: return
      val to = ExifInterface(target.absolutePath)
      for (tag in EXIF_TAGS) {
        val v = from.getAttribute(tag)
        if (v != null) to.setAttribute(tag, v)
      }
      // The pixels were decoded as stored, so the original orientation still applies.
      to.setAttribute(ExifInterface.TAG_IMAGE_WIDTH, width.toString())
      to.setAttribute(ExifInterface.TAG_IMAGE_LENGTH, height.toString())
      to.setAttribute(ExifInterface.TAG_PIXEL_X_DIMENSION, width.toString())
      to.setAttribute(ExifInterface.TAG_PIXEL_Y_DIMENSION, height.toString())
      to.saveAttributes()
    } catch (e: Exception) {
      // The copy is still a valid photo without EXIF.
    }
  }

  /**
   * The unredacted original. Android hides the place a photo was taken from apps without the
   * media location permission; with it, the full EXIF has to be asked for explicitly.
   */
  private fun original(uri: Uri): Uri {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return uri
    if (context.checkSelfPermission(Manifest.permission.ACCESS_MEDIA_LOCATION) != PackageManager.PERMISSION_GRANTED) return uri
    return try {
      MediaStore.setRequireOriginal(uri)
    } catch (e: Exception) {
      uri
    }
  }

  private fun insert(file: File, meta: Meta, video: Boolean): Uri {
    val base = meta.name.substringBeforeLast('.', meta.name)
    val name = "$base.${if (video) "mp4" else "jpg"}"
    val mime = if (video) "video/mp4" else "image/jpeg"
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
      return write(if (video) MediaStore.Video.Media.EXTERNAL_CONTENT_URI else MediaStore.Images.Media.EXTERNAL_CONTENT_URI, null, name, mime, file, meta, video)
    }
    val volume = MediaStore.VOLUME_EXTERNAL_PRIMARY
    val media = if (video) MediaStore.Video.Media.getContentUri(volume) else MediaStore.Images.Media.getContentUri(volume)
    val folder = meta.relativePath
    // Android only lets apps add photos to some folders. For the rest (Download, WhatsApp's own
    // folder…) try the general collection, then a folder of the same name inside Pictures/Movies.
    val leaf = folder?.trimEnd('/')?.substringAfterLast('/')?.takeIf { it.isNotBlank() }
    val top = if (video) "Movies" else "Pictures"
    val places = ArrayList<Pair<Uri, String>>()
    if (folder != null) {
      places.add(media to folder)
      places.add(MediaStore.Files.getContentUri(volume) to folder)
    }
    places.add(media to if (leaf != null && leaf != top) "$top/$leaf/" else "$top/")
    var last: Exception? = null
    for ((collection, path) in places) {
      try {
        return write(collection, path, name, mime, file, meta, video)
      } catch (e: Exception) {
        last = e
      }
    }
    throw last ?: IllegalStateException("Couldn't save the compressed copy")
  }

  private fun write(collection: Uri, path: String?, name: String, mime: String, file: File, meta: Meta, video: Boolean): Uri {
    val resolver = context.contentResolver
    val values = ContentValues().apply {
      put(MediaStore.MediaColumns.DISPLAY_NAME, name)
      put(MediaStore.MediaColumns.MIME_TYPE, mime)
      if (meta.dateTaken > 0) put(MediaStore.Images.ImageColumns.DATE_TAKEN, meta.dateTaken)
      if (path != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        put(MediaStore.MediaColumns.RELATIVE_PATH, path)
        put(MediaStore.MediaColumns.IS_PENDING, 1)
      }
    }
    val uri = resolver.insert(collection, values) ?: throw IllegalStateException("Couldn't create the compressed copy")
    try {
      val out = resolver.openOutputStream(uri) ?: throw IllegalStateException("Couldn't write the compressed copy")
      out.use { o -> file.inputStream().use { it.copyTo(o) } }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        resolver.update(uri, ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }, null, null)
      }
    } catch (e: Exception) {
      try { resolver.delete(uri, null, null) } catch (ignored: Exception) {}
      throw e
    }
    return libraryUri(ContentUris.parseId(uri), video)
  }

  companion object {
    private val EXIF_TAGS = arrayOf(
      ExifInterface.TAG_DATETIME,
      ExifInterface.TAG_DATETIME_ORIGINAL,
      ExifInterface.TAG_DATETIME_DIGITIZED,
      ExifInterface.TAG_OFFSET_TIME,
      ExifInterface.TAG_OFFSET_TIME_ORIGINAL,
      ExifInterface.TAG_OFFSET_TIME_DIGITIZED,
      ExifInterface.TAG_SUBSEC_TIME,
      ExifInterface.TAG_SUBSEC_TIME_ORIGINAL,
      ExifInterface.TAG_SUBSEC_TIME_DIGITIZED,
      ExifInterface.TAG_ORIENTATION,
      ExifInterface.TAG_MAKE,
      ExifInterface.TAG_MODEL,
      ExifInterface.TAG_F_NUMBER,
      ExifInterface.TAG_EXPOSURE_TIME,
      ExifInterface.TAG_ISO_SPEED_RATINGS,
      ExifInterface.TAG_FOCAL_LENGTH,
      ExifInterface.TAG_FOCAL_LENGTH_IN_35MM_FILM,
      ExifInterface.TAG_FLASH,
      ExifInterface.TAG_WHITE_BALANCE,
      ExifInterface.TAG_GPS_LATITUDE,
      ExifInterface.TAG_GPS_LATITUDE_REF,
      ExifInterface.TAG_GPS_LONGITUDE,
      ExifInterface.TAG_GPS_LONGITUDE_REF,
      ExifInterface.TAG_GPS_ALTITUDE,
      ExifInterface.TAG_GPS_ALTITUDE_REF,
      ExifInterface.TAG_GPS_TIMESTAMP,
      ExifInterface.TAG_GPS_DATESTAMP,
    )

    private const val MIN_FREE = 250_000_000L
    private const val MAX_ATTEMPTS = 2
    private const val MAX_DECODE_PIXELS = 36_000_000L

    /** A media id in exactly the form the media library uses (it differs on Android 10). */
    fun libraryUri(id: Long, video: Boolean): Uri {
      val base = if (Build.VERSION.SDK_INT == Build.VERSION_CODES.Q) {
        val v = MediaStore.VOLUME_EXTERNAL_PRIMARY
        if (video) MediaStore.Video.Media.getContentUri(v) else MediaStore.Images.Media.getContentUri(v)
      } else {
        if (video) MediaStore.Video.Media.EXTERNAL_CONTENT_URI else MediaStore.Images.Media.EXTERNAL_CONTENT_URI
      }
      return ContentUris.withAppendedId(base, id)
    }

    fun resultsFile(context: Context) = File(context.filesDir, "compress-results.jsonl")

    private val lock = Any()

    fun appendResult(context: Context, result: JSONObject) {
      synchronized(lock) { resultsFile(context).appendText(result.toString() + "\n") }
    }

    /**
     * Every result not acknowledged yet, as { count, results }. They stay on disk until
     * [ackResults], so a crash between reading and saving them loses nothing.
     */
    fun readResults(context: Context): JSONObject {
      synchronized(lock) {
        val f = resultsFile(context)
        val out = JSONArray()
        var count = 0
        if (f.exists()) {
          for (line in f.readLines()) {
            count++
            if (line.isBlank()) continue
            try { out.put(JSONObject(line)) } catch (ignored: Exception) {}
          }
        }
        return JSONObject().put("count", count).put("results", out)
      }
    }

    /** Drops the first `count` results, once the app has applied and saved them. */
    fun ackResults(context: Context, count: Int) {
      synchronized(lock) {
        val f = resultsFile(context)
        if (count <= 0 || !f.exists()) return
        val rest = f.readLines().drop(count)
        if (rest.isEmpty()) f.delete() else writeAtomically(f, rest.joinToString("\n") + "\n")
      }
    }
  }
}
