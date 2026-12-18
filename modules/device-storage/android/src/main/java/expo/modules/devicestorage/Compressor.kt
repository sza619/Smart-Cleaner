package expo.modules.devicestorage

import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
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

/** One photo to compress. `id` is the photo's content:// URI (the app's asset id). */
internal data class CompressItem(val id: String, val set: String, val bytes: Long)

internal data class CompressOptions(val maxSide: Int, val quality: Int, val worthIt: Double)

internal data class CompressProgress(
  val done: Int,
  val total: Int,
  val setsDone: Int,
  val sets: Int,
  val saved: Long,
  val current: String?,
  val currentSet: String?,
  val startedAt: Long,
)

/**
 * Re-encodes photos one at a time (one bitmap in memory at once), so large batches can't
 * run the phone out of memory. Each compressed copy is saved next to the original, with the
 * original's EXIF (date, place, camera, orientation) and date taken, so it sorts in the same spot
 * in the gallery. Originals are not touched: the app moves them to its trash, from where they can
 * be restored until the user empties it.
 *
 * Every finished photo is appended to a results file, so the app can pick up the outcome even if
 * it was closed while this ran.
 */
internal class Compressor(
  private val context: Context,
  private val items: List<CompressItem>,
  private val options: CompressOptions,
  private val onProgress: (CompressProgress) -> Unit,
) {
  @Volatile var cancelled = false

  fun run() {
    val startedAt = System.currentTimeMillis()
    val sets = items.map { it.set }.distinct().size
    var setsDone = 0
    var saved = 0L
    var lastSet: String? = null
    onProgress(CompressProgress(0, items.size, 0, sets, 0, items.firstOrNull()?.id, items.firstOrNull()?.set, startedAt))
    for ((i, item) in items.withIndex()) {
      if (cancelled) break
      if (lastSet != null && item.set != lastSet) setsDone++
      lastSet = item.set
      onProgress(CompressProgress(i, items.size, setsDone, sets, saved, item.id, item.set, startedAt))
      val result = try {
        compressOne(item)
      } catch (e: OutOfMemoryError) {
        System.gc()
        JSONObject().put("id", item.id).put("status", "failed").put("error", "Out of memory")
      } catch (e: Exception) {
        JSONObject().put("id", item.id).put("status", "failed").put("error", e.message ?: e.javaClass.simpleName)
      }
      if (result.optString("status") == "ok") saved += result.optLong("before") - result.optLong("after")
      appendResult(context, result)
      val last = i == items.size - 1
      onProgress(CompressProgress(i + 1, items.size, if (last) sets else setsDone, sets, saved, item.id, item.set, startedAt))
    }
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
    while (longest / (sample * 2) >= options.maxSide) sample *= 2

    val decoded = resolver.openInputStream(source)?.use {
      BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = sample })
    } ?: return failed(item, "Can't decode the photo")

    var bitmap = decoded
    val dl = maxOf(decoded.width, decoded.height)
    if (dl > options.maxSide) {
      val scale = options.maxSide.toDouble() / dl
      val scaled = Bitmap.createScaledBitmap(decoded, (decoded.width * scale).toInt().coerceAtLeast(1), (decoded.height * scale).toInt().coerceAtLeast(1), true)
      if (scaled !== decoded) decoded.recycle()
      bitmap = scaled
    }
    val outW = bitmap.width
    val outH = bitmap.height

    val tmp = File(context.cacheDir, "compress-${System.nanoTime()}.jpg")
    try {
      FileOutputStream(tmp).use { bitmap.compress(Bitmap.CompressFormat.JPEG, options.quality, it) }
      bitmap.recycle()
      val after = tmp.length()
      if (after <= 0 || after >= before * options.worthIt) {
        return JSONObject().put("id", item.id).put("status", "skipped").put("before", before).put("after", after)
      }
      copyExif(source, tmp, outW, outH)
      val finalSize = tmp.length()
      val newUri = insert(tmp, meta) ?: return failed(item, "Couldn't save the compressed copy")
      return JSONObject()
        .put("id", item.id)
        .put("status", "ok")
        .put("newId", newUri.toString())
        .put("before", before)
        .put("after", finalSize)
        .put("width", outW)
        .put("height", outH)
    } finally {
      tmp.delete()
      if (!bitmap.isRecycled) bitmap.recycle()
    }
  }

  /**
   * Saves an already compressed JPEG (made elsewhere, e.g. a preview) as a copy of `sourceId`:
   * same folder, EXIF and date taken as the original. Returns the new photo's id, or null.
   */
  fun saveCopy(sourceId: String, file: File): String? {
    val source = Uri.parse(sourceId)
    val meta = readMeta(source)
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(file.absolutePath, bounds)
    copyExif(source, file, bounds.outWidth, bounds.outHeight)
    return insert(file, meta)?.toString()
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
      val from = context.contentResolver.openInputStream(source)?.use { ExifInterface(it) } ?: return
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

  private fun insert(file: File, meta: Meta): Uri? {
    val resolver = context.contentResolver
    val base = meta.name.substringBeforeLast('.', meta.name)
    val values = ContentValues().apply {
      put(MediaStore.MediaColumns.DISPLAY_NAME, "$base.jpg")
      put(MediaStore.MediaColumns.MIME_TYPE, "image/jpeg")
      if (meta.dateTaken > 0) put(MediaStore.Images.ImageColumns.DATE_TAKEN, meta.dateTaken)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        put(MediaStore.MediaColumns.RELATIVE_PATH, meta.relativePath ?: "Pictures/")
        put(MediaStore.MediaColumns.IS_PENDING, 1)
      }
    }
    val collection = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
    } else {
      MediaStore.Images.Media.EXTERNAL_CONTENT_URI
    }
    val uri = resolver.insert(collection, values) ?: return null
    try {
      val out = resolver.openOutputStream(uri) ?: throw IllegalStateException("No output stream")
      out.use { o -> file.inputStream().use { it.copyTo(o) } }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        val done = ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }
        resolver.update(uri, done, null, null)
      }
    } catch (e: Exception) {
      try { resolver.delete(uri, null, null) } catch (ignored: Exception) {}
      return null
    }
    // Keep the id in the same form the media library uses (…/images/media/<id>).
    return try {
      ContentUris.withAppendedId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, ContentUris.parseId(uri))
    } catch (e: Exception) {
      uri
    }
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

    fun resultsFile(context: Context) = File(context.filesDir, "compress-results.jsonl")

    private val lock = Any()

    fun appendResult(context: Context, result: JSONObject) {
      synchronized(lock) { resultsFile(context).appendText(result.toString() + "\n") }
    }

    /** Returns every result recorded so far and clears them, so each is applied once. */
    fun takeResults(context: Context): JSONArray {
      synchronized(lock) {
        val f = resultsFile(context)
        val out = JSONArray()
        if (!f.exists()) return out
        for (line in f.readLines()) {
          if (line.isBlank()) continue
          try { out.put(JSONObject(line)) } catch (ignored: Exception) {}
        }
        f.delete()
        return out
      }
    }
  }
}
