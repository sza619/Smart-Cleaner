package expo.modules.devicestorage

import android.app.ActivityManager
import android.app.ApplicationExitInfo
import android.content.Context
import android.os.Build
import android.os.Environment
import android.os.StatFs
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * A short, private log of background work, kept on the phone. It holds counts, times and error
 * messages (no photo names), so "it stopped halfway" can be traced to an actual cause.
 */
internal object WorkLog {
  private const val MAX_BYTES = 64 * 1024L

  private fun file(context: Context) = File(context.filesDir, "work-log.txt")

  private fun time(ms: Long) = SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US).format(Date(ms))

  private val FILE_PATH = Regex("(?:file://|content://)\\S+|/(?:storage|data|sdcard|mnt)/[^:()\\n]*")

  @Synchronized
  fun add(context: Context, text: String) {
    try {
      val f = file(context)
      if (f.length() > MAX_BYTES) {
        val lines = f.readLines()
        f.writeText(lines.takeLast(lines.size / 2).joinToString("\n") + "\n")
      }
      // The report is meant to be shared, so it must not carry file names.
      val clean = text.replace(FILE_PATH, "<file>").replace('\n', ' ')
      f.appendText("${time(System.currentTimeMillis())}  $clean\n")
    } catch (ignored: Exception) {
      // Logging must never break the job.
    }
  }

  fun memory(): String {
    val rt = Runtime.getRuntime()
    val used = (rt.totalMemory() - rt.freeMemory()) / 1_000_000
    return "memory $used of ${rt.maxMemory() / 1_000_000} MB"
  }

  /** The log plus why Android last closed the app (Android 11+). */
  @Synchronized
  fun report(context: Context): String {
    val sb = StringBuilder()
    sb.append("Phone: ${Build.MANUFACTURER} ${Build.MODEL}, Android ${Build.VERSION.RELEASE} (${Build.VERSION.SDK_INT})\n")
    sb.append("Free space: ${BackgroundWork.formatBytes(freeSpace())}\n\n")
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      try {
        val am = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
        val exits = am.getHistoricalProcessExitReasons(context.packageName, 0, 8)
        sb.append("Why Android last closed the app:\n")
        if (exits.isEmpty()) sb.append("  nothing recorded\n")
        for (e in exits) {
          sb.append("  ${time(e.timestamp)}  ${reason(e.reason)}")
          e.description?.takeIf { it.isNotBlank() }?.let { sb.append(" ($it)") }
          sb.append(", ${e.rss / 1024} MB in use\n")
        }
        sb.append("\n")
      } catch (ignored: Exception) {
        // Not available on this phone.
      }
    }
    sb.append("Background work:\n")
    val f = file(context)
    sb.append(if (f.exists()) f.readText() else "nothing yet\n")
    return sb.toString()
  }

  private fun reason(r: Int): String {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return "unknown"
    return when (r) {
      ApplicationExitInfo.REASON_ANR -> "stopped responding"
      ApplicationExitInfo.REASON_CRASH -> "crashed (app code)"
      ApplicationExitInfo.REASON_CRASH_NATIVE -> "crashed (native code)"
      ApplicationExitInfo.REASON_LOW_MEMORY -> "phone ran low on memory"
      ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE -> "used too much battery or CPU"
      ApplicationExitInfo.REASON_USER_REQUESTED -> "closed by you or by an app update"
      ApplicationExitInfo.REASON_USER_STOPPED -> "force stopped"
      ApplicationExitInfo.REASON_EXIT_SELF -> "closed itself"
      ApplicationExitInfo.REASON_SIGNALED -> "ended by the system"
      ApplicationExitInfo.REASON_PERMISSION_CHANGE -> "a permission was changed"
      ApplicationExitInfo.REASON_OTHER -> "ended by the system (battery saver or cleanup)"
      else -> "ended (code $r)"
    }
  }
}

/** Free space on shared storage, in bytes. */
internal fun freeSpace(): Long = try {
  StatFs(Environment.getExternalStorageDirectory().absolutePath).availableBytes
} catch (e: Exception) {
  Long.MAX_VALUE
}
