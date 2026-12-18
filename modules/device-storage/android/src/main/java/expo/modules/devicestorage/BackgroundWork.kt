package expo.modules.devicestorage

import android.content.Context
import android.os.Process
import org.json.JSONObject
import java.util.concurrent.CopyOnWriteArrayList

/**
 * Runs the long jobs (file scan, photo compression) on their own threads, outside React Native,
 * and keeps the app alive with a foreground service while they run, so they continue when the
 * app is in the background and report progress in a notification.
 */
internal object BackgroundWork {
  @Volatile var fileScan: FileScanProgress? = null
    private set
  @Volatile var fileScanRunning = false
    private set
  @Volatile var compress: CompressProgress? = null
    private set
  @Volatile var compressRunning = false
    private set

  /** How the last finished job ended, for the completion notification. */
  @Volatile var lastFinished: String? = null

  private var scanner: FileScanner? = null
  private var compressor: Compressor? = null

  val listeners = CopyOnWriteArrayList<(String, Map<String, Any?>) -> Unit>()

  val anyRunning: Boolean get() = fileScanRunning || compressRunning

  // ---- File scan -------------------------------------------------------------

  @Synchronized
  fun startFileScan(context: Context): Boolean {
    if (fileScanRunning) return false
    val app = context.applicationContext
    val s = FileScanner(app) { p ->
      fileScan = p
      emit("fileScan", fileScanMap())
      WorkService.refresh(app)
    }
    scanner = s
    fileScanRunning = true
    fileScan = FileScanProgress("index", 0, 0, 0, System.currentTimeMillis())
    WorkService.start(app)
    thread("file-scan") {
      var error: String? = null
      try {
        s.run()
      } catch (e: Throwable) {
        error = e.message ?: e.javaClass.simpleName
      }
      val cancelled = s.cancelled
      synchronized(this) {
        fileScanRunning = false
        scanner = null
      }
      val p = fileScan
      if (error == null && !cancelled) lastFinished = "Files scanned · ${p?.found ?: 0} to review"
      emit("fileScan", fileScanMap() + mapOf("finished" to true, "cancelled" to cancelled, "error" to error))
      WorkService.refresh(app)
    }
    return true
  }

  fun cancelFileScan() {
    scanner?.cancelled = true
  }

  fun fileScanMap(): Map<String, Any?> {
    val p = fileScan
    return mapOf(
      "running" to fileScanRunning,
      "phase" to (p?.phase ?: "idle"),
      "checked" to (p?.checked ?: 0L).toDouble(),
      "estimate" to (p?.estimate ?: 0L).toDouble(),
      "found" to (p?.found ?: 0),
      "startedAt" to (p?.startedAt ?: 0L).toDouble(),
    )
  }

  // ---- Compression -----------------------------------------------------------

  @Synchronized
  fun startCompression(context: Context, items: List<CompressItem>, options: CompressOptions): Boolean {
    if (compressRunning || items.isEmpty()) return false
    val app = context.applicationContext
    val c = Compressor(app, items, options) { p ->
      compress = p
      emit("compress", compressMap())
      WorkService.refresh(app)
    }
    compressor = c
    compressRunning = true
    compress = CompressProgress(0, items.size, 0, items.map { it.set }.distinct().size, 0, null, null, System.currentTimeMillis())
    WorkService.start(app)
    thread("compress") {
      var error: String? = null
      try {
        c.run()
      } catch (e: Throwable) {
        error = e.message ?: e.javaClass.simpleName
      }
      val cancelled = c.cancelled
      synchronized(this) {
        compressRunning = false
        compressor = null
      }
      val p = compress
      if (error == null) {
        lastFinished = "Compression ${if (cancelled) "stopped" else "done"} · saved ${formatBytes(p?.saved ?: 0)}"
      }
      emit("compress", compressMap() + mapOf("finished" to true, "cancelled" to cancelled, "error" to error))
      WorkService.refresh(app)
    }
    return true
  }

  fun cancelCompression() {
    compressor?.cancelled = true
  }

  fun compressMap(): Map<String, Any?> {
    val p = compress
    return mapOf(
      "running" to compressRunning,
      "done" to (p?.done ?: 0),
      "total" to (p?.total ?: 0),
      "setsDone" to (p?.setsDone ?: 0),
      "sets" to (p?.sets ?: 0),
      "saved" to (p?.saved ?: 0L).toDouble(),
      "current" to p?.current,
      "currentSet" to p?.currentSet,
      "startedAt" to (p?.startedAt ?: 0L).toDouble(),
    )
  }

  // ---- Shared ----------------------------------------------------------------

  private fun emit(kind: String, body: Map<String, Any?>) {
    for (l in listeners) {
      try {
        l(kind, body)
      } catch (ignored: Throwable) {
        // A listener from a reloaded JS runtime can fail; ignore it.
      }
    }
  }

  private fun thread(name: String, body: () -> Unit) {
    val t = Thread({
      // Below normal priority so the UI stays smooth while this runs.
      Process.setThreadPriority(Process.THREAD_PRIORITY_BACKGROUND)
      body()
    }, "keep-or-toss-$name")
    t.isDaemon = true
    t.start()
  }

  fun formatBytes(bytes: Long): String {
    val b = bytes.toDouble()
    return when {
      b >= 1e9 -> String.format("%.2f GB", b / 1e9)
      b >= 1e6 -> String.format("%.1f MB", b / 1e6)
      b >= 1e3 -> String.format("%.0f KB", b / 1e3)
      else -> "${bytes} B"
    }
  }

  fun toJson(map: Map<String, Any?>): String = JSONObject(map).toString()
}
