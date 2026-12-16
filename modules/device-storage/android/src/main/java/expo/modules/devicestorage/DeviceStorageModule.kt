package expo.modules.devicestorage

import android.Manifest
import android.app.AppOpsManager
import android.app.usage.StorageStatsManager
import android.app.usage.UsageStatsManager
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.drawable.Drawable
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.Process
import android.os.storage.StorageManager
import android.provider.Settings
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.io.FileOutputStream
import java.util.ArrayDeque

/**
 * Android-only helpers for the optional Apps and Files tools.
 * Nothing here runs until the user opens one of those tools and grants its permission.
 */
class DeviceStorageModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("DeviceStorage")

    // ---- Apps --------------------------------------------------------------

    Function("hasUsageAccess") { hasUsageAccess() }

    Function("openUsageAccessSettings") {
      startSettings(Settings.ACTION_USAGE_ACCESS_SETTINGS, withPackage = true)
    }

    AsyncFunction("listApps") Coroutine { includeSystem: Boolean ->
      withContext(Dispatchers.IO) { listApps(includeSystem) }
    }

    Function("isInstalled") { packageName: String -> packageInfo(packageName) != null }

    Function("uninstall") { packageName: String ->
      val intent = Intent(Intent.ACTION_DELETE, Uri.parse("package:$packageName"))
      launch(intent)
    }

    Function("openAppInfo") { packageName: String ->
      launch(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName")))
    }

    // ---- Files -------------------------------------------------------------

    Function("hasAllFilesAccess") { hasAllFilesAccess() }

    Function("requestAllFilesAccess") { requestAllFilesAccess() }

    AsyncFunction("scanFiles") Coroutine { ->
      withContext(Dispatchers.IO) { scanFiles() }
    }

    AsyncFunction("deleteFiles") Coroutine { paths: List<String> ->
      withContext(Dispatchers.IO) { deleteFiles(paths) }
    }
  }

  // ---------------------------------------------------------------------------
  // Shared
  // ---------------------------------------------------------------------------

  private fun launch(intent: Intent): Boolean {
    val activity = appContext.currentActivity
    return try {
      if (activity != null) {
        activity.startActivity(intent)
      } else {
        context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      }
      true
    } catch (e: ActivityNotFoundException) {
      false
    } catch (e: SecurityException) {
      false
    }
  }

  /** Opens a Settings page, pointed at this app when the device supports it. */
  private fun startSettings(action: String, withPackage: Boolean): Boolean {
    if (withPackage && launch(Intent(action, Uri.parse("package:${context.packageName}")))) return true
    return launch(Intent(action))
  }

  private fun packageInfo(packageName: String): PackageInfo? {
    val pm = context.packageManager
    return try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        pm.getPackageInfo(packageName, PackageManager.PackageInfoFlags.of(0))
      } else {
        @Suppress("DEPRECATION")
        pm.getPackageInfo(packageName, 0)
      }
    } catch (e: PackageManager.NameNotFoundException) {
      null
    }
  }

  // ---------------------------------------------------------------------------
  // Apps
  // ---------------------------------------------------------------------------

  private fun hasUsageAccess(): Boolean {
    val ops = context.getSystemService(Context.APP_OPS_SERVICE) as AppOpsManager
    val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      ops.unsafeCheckOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), context.packageName)
    } else {
      @Suppress("DEPRECATION")
      ops.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), context.packageName)
    }
    return if (mode == AppOpsManager.MODE_DEFAULT) {
      context.checkCallingOrSelfPermission(Manifest.permission.PACKAGE_USAGE_STATS) == PackageManager.PERMISSION_GRANTED
    } else {
      mode == AppOpsManager.MODE_ALLOWED
    }
  }

  /** Last time each app was used, within the usage history Android keeps (up to about two years). */
  private fun lastUsedTimes(): Map<String, Long> {
    val usm = context.getSystemService(Context.USAGE_STATS_SERVICE) as UsageStatsManager
    val end = System.currentTimeMillis()
    val begin = end - 2L * 365 * 24 * 60 * 60 * 1000
    return try {
      usm.queryAndAggregateUsageStats(begin, end).mapValues { (_, s) ->
        val visible = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) s.lastTimeVisible else 0L
        maxOf(s.lastTimeUsed, visible)
      }
    } catch (e: Exception) {
      emptyMap()
    }
  }

  private fun listApps(includeSystem: Boolean): List<Map<String, Any?>> {
    val pm = context.packageManager
    val apps: List<ApplicationInfo> = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      pm.getInstalledApplications(PackageManager.ApplicationInfoFlags.of(0))
    } else {
      @Suppress("DEPRECATION")
      pm.getInstalledApplications(0)
    }
    val usage = hasUsageAccess()
    val lastUsed = if (usage) lastUsedTimes() else emptyMap()
    val stats: StorageStatsManager? =
      if (usage && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.getSystemService(StorageStatsManager::class.java) else null
    val iconDir = File(context.cacheDir, "app-icons").apply { mkdirs() }
    val user = Process.myUserHandle()

    val out = ArrayList<Map<String, Any?>>()
    for (ai in apps) {
      if (ai.packageName == context.packageName) continue
      val system = (ai.flags and ApplicationInfo.FLAG_SYSTEM) != 0
      if (system && !includeSystem) continue
      // System components without a launcher icon are noise.
      if (system && pm.getLaunchIntentForPackage(ai.packageName) == null) continue
      val pi = packageInfo(ai.packageName) ?: continue

      var appBytes = -1L
      var dataBytes = -1L
      var cacheBytes = -1L
      if (stats != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        try {
          val st = stats.queryStatsForPackage(ai.storageUuid ?: StorageManager.UUID_DEFAULT, ai.packageName, user)
          appBytes = st.appBytes
          dataBytes = st.dataBytes
          cacheBytes = st.cacheBytes
        } catch (e: Exception) {
          // Not available for this package.
        }
      }
      // Without usage access, the installed package files still give the app's own size.
      if (appBytes < 0) {
        appBytes = apkBytes(ai)
      }

      val versionCode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) pi.longVersionCode else {
        @Suppress("DEPRECATION")
        pi.versionCode.toLong()
      }
      val icon = File(iconDir, "${ai.packageName}-$versionCode.png")
      if (!icon.exists()) {
        try {
          saveIcon(pm.getApplicationIcon(ai), icon)
        } catch (e: Exception) {
          // No icon.
        }
      }

      out.add(
        mapOf(
          "packageName" to ai.packageName,
          "label" to pm.getApplicationLabel(ai).toString(),
          "system" to system,
          "versionName" to (pi.versionName ?: ""),
          "installed" to pi.firstInstallTime.toDouble(),
          "updated" to pi.lastUpdateTime.toDouble(),
          "appBytes" to appBytes.toDouble(),
          // dataBytes includes the cache.
          "dataBytes" to dataBytes.toDouble(),
          "cacheBytes" to cacheBytes.toDouble(),
          "lastUsed" to (lastUsed[ai.packageName] ?: 0L).toDouble(),
          "icon" to if (icon.exists()) Uri.fromFile(icon).toString() else null,
        )
      )
    }
    return out
  }

  private fun apkBytes(ai: ApplicationInfo): Long {
    var total = 0L
    try {
      total += File(ai.sourceDir).length()
      ai.splitSourceDirs?.forEach { total += File(it).length() }
    } catch (e: Exception) {
      return -1L
    }
    return total
  }

  private fun saveIcon(drawable: Drawable, file: File) {
    val size = 96
    val bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bmp)
    drawable.setBounds(0, 0, size, size)
    drawable.draw(canvas)
    FileOutputStream(file).use { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }
    bmp.recycle()
  }

  // ---------------------------------------------------------------------------
  // Files
  // ---------------------------------------------------------------------------

  private fun hasAllFilesAccess(): Boolean {
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      Environment.isExternalStorageManager()
    } else {
      context.checkSelfPermission(Manifest.permission.READ_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED &&
        context.checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED
    }
  }

  private fun requestAllFilesAccess(): Boolean {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      if (launch(Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:${context.packageName}")))) return true
      return launch(Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION))
    }
    val activity = appContext.currentActivity ?: return false
    activity.requestPermissions(
      arrayOf(Manifest.permission.READ_EXTERNAL_STORAGE, Manifest.permission.WRITE_EXTERNAL_STORAGE),
      REQUEST_STORAGE
    )
    return true
  }

  private fun kindOf(ext: String): String = when (ext) {
    "apk", "apks", "xapk", "apkm" -> "apk"
    "pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "txt", "csv", "odt", "ods", "odp", "rtf", "epub" -> "document"
    "zip", "rar", "7z", "tar", "gz", "tgz", "bz2", "xz" -> "archive"
    "mp3", "m4a", "aac", "wav", "ogg", "opus", "amr", "flac", "wma" -> "audio"
    "jpg", "jpeg", "png", "gif", "webp", "heic", "heif", "bmp", "dng" -> "image"
    "mp4", "mkv", "mov", "avi", "webm", "3gp", "m4v" -> "video"
    else -> "other"
  }

  /**
   * Walks shared storage and returns the files worth reviewing (installers, documents, archives,
   * audio, anything large, anything in Downloads) plus empty folders. Android/data and Android/obb
   * are skipped: apps keep private data there and Android doesn't allow access.
   */
  private fun scanFiles(): Map<String, Any?> {
    val root = Environment.getExternalStorageDirectory()
    val rootPath = root.absolutePath
    val skip = setOf("$rootPath/Android/data", "$rootPath/Android/obb")
    val downloads = File(root, Environment.DIRECTORY_DOWNLOADS).absolutePath
    val entries = ArrayList<Map<String, Any?>>()
    val emptyDirs = ArrayList<Map<String, Any?>>()
    var totalFiles = 0
    var totalBytes = 0L

    val stack = ArrayDeque<Pair<File, Int>>()
    stack.push(root to 0)
    while (stack.isNotEmpty()) {
      val (dir, depth) = stack.pop()
      val children = dir.listFiles() ?: continue
      if (children.isEmpty() && depth >= 2 && !dir.absolutePath.startsWith("$rootPath/Android")) {
        emptyDirs.add(mapOf("path" to dir.absolutePath, "name" to dir.name, "modified" to dir.lastModified().toDouble()))
        continue
      }
      for (f in children) {
        val path = f.absolutePath
        if (path in skip) continue
        if (f.isDirectory) {
          if (depth < 40 && !isSymlink(f)) stack.push(f to depth + 1)
          continue
        }
        val size = f.length()
        totalFiles++
        totalBytes += size
        val ext = f.extension.lowercase()
        val kind = kindOf(ext)
        val inDownloads = path.startsWith("$downloads/")
        val interesting = kind == "apk" || kind == "document" || kind == "archive" || kind == "audio" ||
          size >= LARGE_BYTES || inDownloads
        if (!interesting) continue
        entries.add(
          mapOf(
            "path" to path,
            "name" to f.name,
            "size" to size.toDouble(),
            "modified" to f.lastModified().toDouble(),
            "kind" to kind,
            "downloads" to inDownloads,
          )
        )
      }
    }
    entries.sortByDescending { it["size"] as Double }
    return mapOf(
      "files" to entries.take(MAX_ENTRIES),
      "emptyDirs" to emptyDirs.take(MAX_EMPTY_DIRS),
      "totalFiles" to totalFiles,
      "totalBytes" to totalBytes.toDouble(),
    )
  }

  /** Symlinked folders are skipped so a link loop can't make the walk endless (the depth cap is a backstop). */
  private fun isSymlink(f: File): Boolean = try {
    Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && java.nio.file.Files.isSymbolicLink(f.toPath())
  } catch (e: Exception) {
    true
  }

  /** Deletes files (and empty folders) inside shared storage only. */
  private fun deleteFiles(paths: List<String>): Map<String, Any?> {
    val root = Environment.getExternalStorageDirectory().canonicalPath
    var deleted = 0
    var bytes = 0L
    val failed = ArrayList<String>()
    val changed = ArrayList<String>()
    for (p in paths) {
      val f = File(p)
      val canonical = try { f.canonicalPath } catch (e: Exception) { null }
      if (canonical == null || !canonical.startsWith("$root/") || !f.exists()) {
        failed.add(p)
        continue
      }
      if (f.isDirectory) {
        if (f.list()?.isEmpty() == true && f.delete()) deleted++ else failed.add(p)
        continue
      }
      val size = f.length()
      if (f.delete()) {
        deleted++
        bytes += size
        changed.add(p)
      } else {
        failed.add(p)
      }
    }
    // Let the gallery and other apps know the files are gone.
    if (changed.isNotEmpty()) {
      try {
        MediaScannerConnection.scanFile(context, changed.toTypedArray(), null, null)
      } catch (e: Exception) {
        // Not critical.
      }
    }
    return mapOf("deleted" to deleted, "bytes" to bytes.toDouble(), "failed" to failed)
  }

  companion object {
    private const val REQUEST_STORAGE = 7311
    private const val LARGE_BYTES = 50L * 1024 * 1024
    private const val MAX_ENTRIES = 5000
    private const val MAX_EMPTY_DIRS = 500
  }
}
