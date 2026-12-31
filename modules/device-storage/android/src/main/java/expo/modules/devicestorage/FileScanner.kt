package expo.modules.devicestorage

import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.RandomAccessFile
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.attribute.BasicFileAttributes
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.ForkJoinPool
import java.util.concurrent.ForkJoinTask
import java.util.concurrent.RecursiveAction
import java.util.concurrent.atomic.AtomicLong

/**
 * Finds the files worth reviewing on shared storage, in three passes:
 *
 * 1. The system's file index (MediaStore), which answers in a second or two. Results are
 *    published right away so the Files screen has something to show.
 * 2. A walk of the folders (several threads, one stat per entry) that adds files the index
 *    doesn't know about and finds empty folders.
 *
 * 3. Files of the same size are compared by content to find real duplicates.
 *
 * Results are written to a JSON file, so the screen can show the last scan instantly and a scan
 * that finished while the app was closed is not lost.
 */
internal class FileScanner(private val context: Context, private val onProgress: (FileScanProgress) -> Unit) {
  @Volatile var cancelled = false

  private val rootPath = Environment.getExternalStorageDirectory().absolutePath
  private val skip = setOf("$rootPath/Android/data", "$rootPath/Android/obb")
  private val downloads = File(Environment.getExternalStorageDirectory(), Environment.DIRECTORY_DOWNLOADS).absolutePath + "/"

  private class Entry(
    val path: String,
    val name: String,
    val size: Long,
    val modified: Long,
    val kind: String,
    val downloads: Boolean,
    /** For files from WhatsApp, Telegram and the like: "status", "sent", "voice", "video"…; else null. */
    val chat: String?,
  ) {
    /** APKs: the app is already installed in this version or a newer one. */
    @Volatile var installed = false
  }

  private class Junk(val path: String, val type: String, val modified: Long) {
    val bytes = AtomicLong(0)
    val count = AtomicLong(0)
  }

  private class Copy(val path: String, val modified: Long)

  private val entries = ConcurrentHashMap<String, Entry>()
  private val emptyDirs = ConcurrentLinkedQueue<Pair<String, Long>>()
  private val junk = ConcurrentLinkedQueue<Junk>()
  /** Files of 1 MB and up by exact size: only files of equal size can be duplicates. */
  private val bySize = ConcurrentHashMap<Long, ConcurrentLinkedQueue<Copy>>()
  private var duplicates: List<Pair<Long, List<Copy>>> = emptyList()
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
    checkInstallers()
    writeResult(walkFiles.get(), walkBytes.get(), complete = false)

    // Pass 3: compare the contents of files with the same size.
    duplicates = findDuplicates()
    if (cancelled) return
    writeResult(walkFiles.get(), walkBytes.get(), complete = true)
    report("done", force = true)
  }

  /** For the "finished" notification: how much there is to review, and where most of it is. */
  fun summary(): BackgroundWork.Finished {
    val all = entries.values
    val total = all.sumOf { it.size }
    if (total == 0L) return BackgroundWork.Finished("Files checked: nothing to clean", "No large files, old installers or chat media found.", "files")
    val piles = listOf(
      "WhatsApp and Telegram" to all.filter { it.chat != null }.sumOf { it.size },
      "Duplicates" to duplicates.sumOf { (size, copies) -> size * (copies.size - 1) },
      "Downloads" to all.filter { it.downloads }.sumOf { it.size },
      "Installers" to all.filter { it.kind == "apk" }.sumOf { it.size },
      "Large files" to all.filter { it.size >= LARGE_BYTES }.sumOf { it.size },
    ).filter { it.second > 0 }.sortedByDescending { it.second }.take(3)
    return BackgroundWork.Finished(
      "Files checked: ${BackgroundWork.formatBytes(total)} to review",
      piles.joinToString(" · ") { (name, bytes) -> "$name ${BackgroundWork.formatBytes(bytes)}" }.ifEmpty { "Documents and audio" },
      "cleanup",
    )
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
    val chat = chatType(path, kind)
    val interesting = chat != null || kind == "apk" || kind == "document" || kind == "archive" || kind == "audio" || size >= LARGE_BYTES || inDownloads
    if (interesting) entries.putIfAbsent(path, Entry(path, name, size, modified, kind, inDownloads, chat))
  }

  private fun remember(path: String, size: Long, modified: Long) {
    // Hidden folders and chat backups belong to apps; copies there are on purpose.
    if (size < MIN_DUPLICATE || path.contains("/.") || isBackup(path.lowercase())) return
    bySize.getOrPut(size) { ConcurrentLinkedQueue() }.add(Copy(path, modified))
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

  private fun installedPackage(name: String): Boolean = try {
    context.packageManager.getPackageInfo(name, 0)
    true
  } catch (e: PackageManager.NameNotFoundException) {
    false
  }

  /** What a folder is, when the whole folder can go: thumbnails, or left behind by a removed app. */
  private fun junkType(path: String, name: String): String? {
    if (name in THUMBNAIL_DIRS) return "thumbnails"
    if (path == "$rootPath/Android/media/$name" && name.contains('.') && !installedPackage(name)) return "leftover"
    return null
  }

  private fun measure(dir: File, into: Junk, depth: Int = 0) {
    if (cancelled || depth > MAX_DEPTH) return
    for (f in dir.listFiles() ?: return) {
      if (isLink(f)) continue
      if (f.isDirectory) {
        measure(f, into, depth + 1)
      } else if (f.name !in KEEP_IN_THUMBNAILS) {
        into.bytes.addAndGet(f.length())
        into.count.incrementAndGet()
      }
    }
  }

  private fun checkInstallers() {
    val pm = context.packageManager
    for (e in entries.values.filter { it.kind == "apk" && it.path.endsWith(".apk", ignoreCase = true) }.take(200)) {
      if (cancelled) return
      try {
        val apk = pm.getPackageArchiveInfo(e.path, 0) ?: continue
        val mine = pm.getPackageInfo(apk.packageName, 0)
        @Suppress("DEPRECATION")
        e.installed = mine.versionCode >= apk.versionCode
      } catch (ignored: Exception) {
        // Not installed, or not a readable APK.
      }
    }
  }

  private fun digest(path: String, whole: Boolean): String? = try {
    val md = MessageDigest.getInstance("SHA-256")
    RandomAccessFile(path, "r").use { f ->
      val buf = ByteArray(if (whole) 256 * 1024 else SAMPLE)
      if (whole) {
        while (!cancelled) {
          val n = f.read(buf)
          if (n < 0) break
          md.update(buf, 0, n)
        }
      } else {
        // Start, middle and end tell almost all different files apart without reading them fully.
        for (at in longArrayOf(0L, f.length() / 2, maxOf(0L, f.length() - SAMPLE))) {
          f.seek(at)
          val n = f.read(buf)
          if (n > 0) md.update(buf, 0, n)
        }
      }
    }
    if (cancelled) null else md.digest().joinToString("") { "%02x".format(it) }
  } catch (e: Exception) {
    null
  }

  /** Groups of byte-for-byte identical files, biggest waste first; the oldest copy comes first. */
  private fun findDuplicates(): List<Pair<Long, List<Copy>>> {
    val groups = bySize.entries.filter { it.value.size > 1 }.sortedByDescending { it.key * (it.value.size - 1) }.take(MAX_DUPLICATE_GROUPS)
    val out = ArrayList<Pair<Long, List<Copy>>>()
    checked.set(0)
    estimate = groups.size.toLong()
    report("hash", force = true)
    var budget = HASH_BUDGET
    for ((size, copies) in groups) {
      if (cancelled) return emptyList()
      for (sample in copies.groupBy { digest(it.path, whole = false) }) {
        if (sample.key == null || sample.value.size < 2) continue
        // Never call files duplicates without having compared all of their contents.
        if (budget < size * sample.value.size) continue
        budget -= size * sample.value.size
        for (same in sample.value.groupBy { digest(it.path, whole = true) }) {
          if (same.key != null && same.value.size > 1) out.add(size to same.value.sortedBy { it.modified })
        }
      }
      checked.incrementAndGet()
      report("hash")
    }
    return out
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
        val type = junkType(path, n)
        if (type != null) {
          val f = File(path)
          if (f.isDirectory) {
            val j = Junk(path, type, f.lastModified())
            measure(f, j)
            if (j.count.get() > 0) junk.add(j)
            // Thumbnails are never worth listing one by one; a leftover folder's files are.
            if (type == "thumbnails") continue
          }
        }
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
          remember(path, size, attrs.lastModifiedTime().toMillis())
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
          remember(path, size, f.lastModified())
        }
      }
      report("walk")
      if (subdirs.isNotEmpty()) ForkJoinTask.invokeAll(subdirs)
    }
  }

  private fun writeResult(totalFiles: Long, totalBytes: Long, complete: Boolean) {
    val sorted = entries.values.sortedByDescending { it.size }
    val listed = sorted.filter { it.chat == null }.take(MAX_ENTRIES) + sorted.filter { it.chat != null }.take(MAX_CHAT)
    val files = JSONArray()
    for (e in listed) {
      files.put(
        JSONObject()
          .put("path", e.path)
          .put("name", e.name)
          .put("size", e.size)
          .put("modified", e.modified)
          .put("kind", e.kind)
          .put("downloads", e.downloads)
          .apply {
            if (e.chat != null) put("chat", e.chat)
            if (e.installed) put("installed", true)
          }
      )
    }
    val dirs = JSONArray()
    for ((path, modified) in emptyDirs.take(MAX_EMPTY_DIRS)) {
      dirs.put(JSONObject().put("path", path).put("name", path.substring(path.lastIndexOf('/') + 1)).put("modified", modified))
    }
    val junkDirs = JSONArray()
    for (j in junk.sortedByDescending { it.bytes.get() }) {
      junkDirs.put(
        JSONObject()
          .put("path", j.path)
          .put("type", j.type)
          .put("bytes", j.bytes.get())
          .put("count", j.count.get())
          .put("modified", j.modified)
      )
    }
    val same = JSONArray()
    for ((size, copies) in duplicates) {
      val paths = JSONArray()
      for (c in copies) paths.put(JSONObject().put("path", c.path).put("modified", c.modified))
      same.put(JSONObject().put("size", size).put("copies", paths))
    }
    val json = JSONObject()
      .put("junk", junkDirs)
      .put("duplicates", same)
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
    private const val MAX_CHAT = 5000
    private const val MIN_DUPLICATE = 1024L * 1024
    private const val MAX_DUPLICATE_GROUPS = 2000
    private const val SAMPLE = 64 * 1024
    /** At most this much is read in full while comparing, to keep the scan to a few minutes. */
    private const val HASH_BUDGET = 8L * 1024 * 1024 * 1024
    private const val MAX_EMPTY_DIRS = 500
    private const val MAX_DEPTH = 40
    private const val WALK_THREADS = 4

    fun resultFile(context: Context) = File(context.filesDir, "file-scan.json")

    /** Folders that only hold generated thumbnails; Android and gallery apps rebuild them. */
    val THUMBNAIL_DIRS = setOf(".thumbnails", ".thumbs")
    val KEEP_IN_THUMBNAILS = setOf(".nomedia", ".database_uuid")

    private fun isBackup(lower: String) = lower.contains("/databases/") || lower.contains("/backups/")

    /** Sorts files saved by chat apps into the piles people clear. Message backups are never listed. */
    fun chatType(path: String, kind: String): String? {
      val p = path.lowercase()
      if (!(p.contains("/whatsapp") || p.contains("com.whatsapp") || p.contains("/telegram") || p.contains("org.telegram"))) return null
      if (isBackup(p) || p.endsWith("/.nomedia")) return null
      return when {
        p.contains("/.statuses/") -> "status"
        p.contains("/sent/") -> "sent"
        p.contains("voice notes/") -> "voice"
        kind == "video" -> "video"
        kind == "image" -> "photo"
        kind == "audio" -> "voice"
        else -> "document"
      }
    }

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

/** Links are never followed: they could point anywhere, or loop. */
internal fun isLink(f: File): Boolean = try {
  if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) Files.isSymbolicLink(f.toPath())
  else File(f.parentFile!!.canonicalFile, f.name).let { it.canonicalPath != it.absolutePath }
} catch (e: Exception) {
  true
}

internal fun writeAtomically(target: File, text: String) {
  val tmp = File(target.parentFile, target.name + ".tmp")
  tmp.writeText(text)
  if (!tmp.renameTo(target)) {
    target.writeText(text)
    tmp.delete()
  }
}
