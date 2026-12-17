package expo.modules.devicestorage

import android.content.Context
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.attribute.BasicFileAttributes
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.ForkJoinPool
import java.util.concurrent.ForkJoinTask
import java.util.concurrent.RecursiveAction
import java.util.concurrent.atomic.AtomicLong

/**
 * Finds the files worth reviewing on shared storage, in two passes:
 *
 * 1. The system's file index (MediaStore), which answers in a second or two. Results are
 *    published right away so the Files screen has something to show.
 * 2. A walk of the folders (several threads, one stat per entry) that adds files the index
 *    doesn't know about and finds empty folders.
 *
 * Results are written to a JSON file, so the screen can show the last scan instantly and a scan
 * that finished while the app was closed is not lost.
 */
internal class FileScanner(private val context: Context, private val onProgress: (FileScanProgress) -> Unit) {
  @Volatile var cancelled = false

  private val rootPath = Environment.getExternalStorageDirectory().absolutePath
  private val skip = setOf("$rootPath/Android/data", "$rootPath/Android/obb")
  private val downloads = File(Environment.getExternalStorageDirectory(), Environment.DIRECTORY_DOWNLOADS).absolutePath + "/"

  private class Entry(val path: String, val name: String, val size: Long, val modified: Long, val kind: String, val downloads: Boolean)

  private val entries = ConcurrentHashMap<String, Entry>()
  private val emptyDirs = ConcurrentLinkedQueue<Pair<String, Long>>()
  private val checked = AtomicLong(0)
  private val walkFiles = AtomicLong(0)
  private val walkBytes = AtomicLong(0)
  private var estimate = 0L
  private var startedAt = 0L

  fun run() {
    startedAt = System.currentTimeMillis()
    report("index", force = true)

    // Pass 1: the system index.
    var indexFiles = 0L
    var indexBytes = 0L
    try {
      val uri = MediaStore.Files.getContentUri("external")
      @Suppress("DEPRECATION")
      val projection = arrayOf(MediaStore.Files.FileColumns.DATA, MediaStore.Files.FileColumns.SIZE, MediaStore.Files.FileColumns.DATE_MODIFIED)
      context.contentResolver.query(uri, projection, null, null, null)?.use { c ->
        estimate = c.count.toLong()
        val iData = c.getColumnIndexOrThrow(projection[0])
        val iSize = c.getColumnIndexOrThrow(projection[1])
        val iMod = c.getColumnIndexOrThrow(projection[2])
        while (c.moveToNext()) {
          if (cancelled) return
          val path = c.getString(iData) ?: continue
          if (!path.startsWith("$rootPath/") || isSkipped(path)) continue
          val size = c.getLong(iSize)
          if (size <= 0L) continue
          indexFiles++
          indexBytes += size
          consider(path, size, c.getLong(iMod) * 1000L)
        }
      }
    } catch (e: Exception) {
      // No index access: the walk below still finds everything.
    }
    if (cancelled) return
    writeResult(indexFiles, indexBytes, complete = false)
    // A folder walk sees a little more than the index (folders, unindexed files).
    estimate = maxOf(estimate, indexFiles) + 1000
    report("walk", force = true)

    // Pass 2: walk the folders.
    val root = Environment.getExternalStorageDirectory()
    val pool = ForkJoinPool(WALK_THREADS)
    try {
      pool.invoke(WalkTask(root, 0))
    } finally {
      pool.shutdownNow()
    }
    if (cancelled) return
    writeResult(walkFiles.get(), walkBytes.get(), complete = true)
    report("done", force = true)
  }

  private fun isSkipped(path: String): Boolean {
    for (s in skip) if (path == s || path.startsWith("$s/")) return true
    return false
  }

  private fun consider(path: String, size: Long, modified: Long) {
    val name = path.substring(path.lastIndexOf('/') + 1)
    val dot = name.lastIndexOf('.')
    val ext = if (dot >= 0) name.substring(dot + 1).lowercase() else ""
    val kind = kindOf(ext)
    val inDownloads = path.startsWith(downloads)
    val interesting = kind == "apk" || kind == "document" || kind == "archive" || kind == "audio" || size >= LARGE_BYTES || inDownloads
    if (interesting) entries.putIfAbsent(path, Entry(path, name, size, modified, kind, inDownloads))
  }

  private var lastReport = 0L

  private fun report(phase: String, force: Boolean = false) {
    val now = System.currentTimeMillis()
    synchronized(this) {
      if (!force && now - lastReport < 250) return
      lastReport = now
    }
    onProgress(FileScanProgress(phase, checked.get(), estimate, entries.size, startedAt))
  }

  private inner class WalkTask(private val dir: File, private val depth: Int) : RecursiveAction() {
    override fun compute() {
      if (cancelled) return
      val names = dir.list() ?: return
      val dirPath = dir.absolutePath
      if (names.isEmpty()) {
        if (depth >= 2 && !dirPath.startsWith("$rootPath/Android")) emptyDirs.add(dirPath to dir.lastModified())
        return
      }
      val subdirs = ArrayList<WalkTask>()
      for (n in names) {
        if (cancelled) return
        val path = "$dirPath/$n"
        if (path in skip) continue
        checked.incrementAndGet()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          val attrs = try {
            Files.readAttributes(File(path).toPath(), BasicFileAttributes::class.java, LinkOption.NOFOLLOW_LINKS)
          } catch (e: Exception) {
            null
          } ?: continue
          if (attrs.isSymbolicLink) continue
          if (attrs.isDirectory) {
            if (depth < MAX_DEPTH) subdirs.add(WalkTask(File(path), depth + 1))
            continue
          }
          val size = attrs.size()
          walkFiles.incrementAndGet()
          walkBytes.addAndGet(size)
          consider(path, size, attrs.lastModifiedTime().toMillis())
        } else {
          val f = File(path)
          if (f.isDirectory) {
            // Symlinked folders are not followed: a link loop must not make the walk endless.
            val canonical = try { f.canonicalPath } catch (e: Exception) { null }
            if (canonical == f.absolutePath && depth < MAX_DEPTH) subdirs.add(WalkTask(f, depth + 1))
            continue
          }
          val size = f.length()
          walkFiles.incrementAndGet()
          walkBytes.addAndGet(size)
          consider(path, size, f.lastModified())
        }
      }
      report("walk")
      if (subdirs.isNotEmpty()) ForkJoinTask.invokeAll(subdirs)
    }
  }

  private fun writeResult(totalFiles: Long, totalBytes: Long, complete: Boolean) {
    val sorted = entries.values.sortedByDescending { it.size }
    val files = JSONArray()
    for (e in sorted.take(MAX_ENTRIES)) {
      files.put(
        JSONObject()
          .put("path", e.path)
          .put("name", e.name)
          .put("size", e.size)
          .put("modified", e.modified)
          .put("kind", e.kind)
          .put("downloads", e.downloads)
      )
    }
    val dirs = JSONArray()
    for ((path, modified) in emptyDirs.take(MAX_EMPTY_DIRS)) {
      dirs.put(JSONObject().put("path", path).put("name", path.substring(path.lastIndexOf('/') + 1)).put("modified", modified))
    }
    val json = JSONObject()
      .put("files", files)
      .put("emptyDirs", dirs)
      .put("totalFiles", totalFiles)
      .put("totalBytes", totalBytes)
      .put("scannedAt", System.currentTimeMillis())
      .put("complete", complete)
    writeAtomically(resultFile(context), json.toString())
  }

  companion object {
    private const val LARGE_BYTES = 50L * 1024 * 1024
    private const val MAX_ENTRIES = 5000
    private const val MAX_EMPTY_DIRS = 500
    private const val MAX_DEPTH = 40
    private const val WALK_THREADS = 4

    fun resultFile(context: Context) = File(context.filesDir, "file-scan.json")

    fun kindOf(ext: String): String = when (ext) {
      "apk", "apks", "xapk", "apkm" -> "apk"
      "pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "txt", "csv", "odt", "ods", "odp", "rtf", "epub" -> "document"
      "zip", "rar", "7z", "tar", "gz", "tgz", "bz2", "xz" -> "archive"
      "mp3", "m4a", "aac", "wav", "ogg", "opus", "amr", "flac", "wma" -> "audio"
      "jpg", "jpeg", "png", "gif", "webp", "heic", "heif", "bmp", "dng" -> "image"
      "mp4", "mkv", "mov", "avi", "webm", "3gp", "m4v" -> "video"
      else -> "other"
    }
  }
}

internal data class FileScanProgress(val phase: String, val checked: Long, val estimate: Long, val found: Int, val startedAt: Long)

internal fun writeAtomically(target: File, text: String) {
  val tmp = File(target.parentFile, target.name + ".tmp")
  tmp.writeText(text)
  if (!tmp.renameTo(target)) {
    target.writeText(text)
    tmp.delete()
  }
}
