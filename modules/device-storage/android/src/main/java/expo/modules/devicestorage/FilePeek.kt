package expo.modules.devicestorage

import android.content.Context
import android.content.Intent
import android.os.Environment
import android.webkit.MimeTypeMap
import androidx.core.content.FileProvider
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.zip.ZipFile

/** Its own class, so it doesn't clash with other modules' file providers. */
class OpenFileProvider : FileProvider()

/** Lets the user see what a file or folder is before deleting it. */
internal object FilePeek {
  private const val MAX_LISTED = 1000
  private const val MAX_DEPTH = 40

  private fun shared(path: String): File? {
    val f = try { File(path).canonicalFile } catch (e: Exception) { return null }
    val root = Environment.getExternalStorageDirectory().canonicalPath
    return if (f.path.startsWith("$root/") && f.exists()) f else null
  }

  /** Opens a file in the user's app for its type; null if the file is gone. */
  fun viewIntent(context: Context, path: String): Intent? {
    val f = shared(path)?.takeIf { it.isFile } ?: return null
    val type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(f.extension.lowercase()) ?: "*/*"
    return Intent(Intent.ACTION_VIEW)
      .setDataAndType(FileProvider.getUriForFile(context, "${context.packageName}.OpenFileProvider", f), type)
      .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
  }

  /** What's in a folder (subfolders included) or a ZIP, as JSON: { total, entries: [{path, name, size, modified, zipped}] }. */
  fun inside(path: String): String {
    val f = shared(path) ?: throw IllegalArgumentException("Not found")
    val entries = JSONArray()
    var total = 0
    fun add(p: String, size: Long, modified: Long, zipped: Boolean) {
      total++
      if (entries.length() >= MAX_LISTED) return
      entries.put(
        JSONObject().put("path", p).put("name", p.substringAfterLast('/')).put("size", maxOf(0L, size)).put("modified", modified).put("zipped", zipped)
      )
    }
    fun walk(dir: File, depth: Int) {
      if (depth > MAX_DEPTH) return
      for (c in dir.listFiles()?.sortedBy { it.name.lowercase() } ?: return) {
        if (isLink(c)) continue
        if (c.isDirectory) walk(c, depth + 1) else add(c.path, c.length(), c.lastModified(), false)
      }
    }
    if (f.isDirectory) walk(f, 0)
    else ZipFile(f).use { zip -> for (e in zip.entries()) if (!e.isDirectory) add(e.name, e.size, e.time, true) }
    return JSONObject().put("total", total).put("entries", entries).toString()
  }

  /** Which app an APK installs, and the version already on the phone, if any. */
  fun apkInfo(context: Context, path: String): Map<String, Any?>? {
    val f = shared(path) ?: return null
    val pm = context.packageManager
    val info = pm.getPackageArchiveInfo(f.path, 0) ?: return null
    val app = info.applicationInfo?.apply {
      // Needed to read the name out of a file that isn't installed.
      sourceDir = f.path
      publicSourceDir = f.path
    }
    val installed = try { pm.getPackageInfo(info.packageName, 0).versionName } catch (e: Exception) { null }
    return mapOf(
      "label" to (app?.loadLabel(pm)?.toString() ?: info.packageName),
      "version" to info.versionName,
      "installed" to installed,
    )
  }
}
