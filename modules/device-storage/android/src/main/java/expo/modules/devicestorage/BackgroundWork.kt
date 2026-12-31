package expo.modules.devicestorage

import android.content.Context
import android.os.PowerManager
import android.os.Process
import java.io.File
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

  /** What the "finished" notification says, and the app screen it opens. */
  class Finished(val title: String, val text: String, val screen: String)

  @Volatile var lastFinished: Finished? = null

  @Volatile private var pausedReason: String? = null

  private var scanner: FileScanner? = null
  @Volatile private var compressor: Compressor? = null

  val listeners = CopyOnWriteArrayList<(String, Map<String, Any?>) -> Unit>()

  val anyRunning: Boolean get() = fileScanRunning || compressRunning

  // ---- File scan -------------------------------------------------------------

  @Synchronized
  fun startFileScan(context: Context): Boolean {
    if (fileScanRunning) return false
    val app = context.applicationContext
    val s = FileScanner(app) { p ->
      fileScan = p
      keepAwake(app)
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
      if (error != null) WorkLog.add(app, "File scan failed: $error")
      if (!anyRunning) letSleep()
      if (error == null && !cancelled) lastFinished = s.summary()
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

  /**
   * Compresses `items`, or adds them to the end of the job that's already running (or waiting).
   */
  fun startCompression(context: Context, items: List<CompressItem>): Boolean {
    if (items.isEmpty()) return false
    val app = context.applicationContext
    synchronized(this) {
      if (compressor?.add(items) == true) {
        WorkLog.add(app, "Added ${items.size} items to the running job")
        return true
      }
    }
    // The previous job is just wrapping up: give it a moment.
    var waited = 0
    while (compressRunning && waited < 2000) {
      Thread.sleep(25)
      waited += 25
    }
    synchronized(this) {
      if (compressRunning) return false
      WorkLog.add(app, "Starting ${items.size} items (${items.count { it.video }} videos), ${WorkLog.memory()}, free ${formatBytes(freeSpace())}")
      JobStore.append(app, items)
      return launchCompression(app)
    }
  }

  /** Carries on with a saved job. False if there is none (or it's already running). */
  @Synchronized
  fun resumeCompression(context: Context): Boolean {
    val app = context.applicationContext
    if (compressRunning || !JobStore.exists(app)) return false
    WorkLog.add(app, "Resuming at ${JobStore.state(app).cursor}, ${WorkLog.memory()}, free ${formatBytes(freeSpace())}")
    return launchCompression(app)
  }

  private fun launchCompression(app: Context): Boolean {
    val items = JobStore.items(app)
    val state = JobStore.state(app)
    if (state.cursor >= items.size) {
      JobStore.clear(app)
      return false
    }
    var lastEmit = 0L
    var lastDone = -1
    val c = Compressor(app, items) { p ->
      compress = p
      keepAwake(app)
      val now = System.currentTimeMillis()
      // Every finished item is reported, but never in a flood that would keep the app busy.
      if (now - lastEmit >= 400 || (p.done != lastDone && now - lastEmit >= 250)) {
        lastEmit = now
        lastDone = p.done
        emit("compress", compressMap())
        WorkService.refresh(app)
      }
    }
    compressor = c
    compressRunning = true
    pausedReason = null
    val now = System.currentTimeMillis()
    val first = items[state.cursor]
    compress = CompressProgress(
      state.cursor, items.size, 0, items.mapTo(HashSet()) { it.set }.size, state.saved, state.compressed, first.id, first.set, first.video, 0,
      if (state.startedAt > 0) state.startedAt else now, state.cursor, now,
    )
    keepAwake(app)
    WorkService.start(app)
    thread("compress") {
      var error: String? = null
      var end = JobEnd.PAUSED
      try {
        end = c.run()
      } catch (e: Throwable) {
        // The queue stays on disk, so the job can carry on next time.
        error = e.message ?: e.javaClass.simpleName
        WorkLog.add(app, "Job stopped by an error: $error")
      }
      if (end != JobEnd.PAUSED) JobStore.clear(app)
      synchronized(this) {
        compressRunning = false
        compressor = null
        pausedReason = if (end == JobEnd.PAUSED) (c.pauseReason ?: "error") else null
      }
      val p = compress
      if (end != JobEnd.PAUSED) {
        val n = p?.compressed ?: 0
        val left = (p?.done ?: 0) - n
        lastFinished = if (n == 0) {
          Finished("Nothing compressed", if (end == JobEnd.CANCELLED) "You stopped it before the first one was done." else "Everything was already small enough, or couldn't be read.", "compressing")
        } else {
          Finished(
            "${if (end == JobEnd.CANCELLED) "Compression stopped" else "Compression done"}: ${formatBytes(p?.saved ?: 0)} smaller",
            "${plural(n, "item")} compressed${if (left > 0) ", $left left as they were" else ""}. The originals are in the app's trash: empty it to get the space back.",
            "trash",
          )
        }
      }
      if (!anyRunning) letSleep()
      emit("compress", compressMap() + mapOf("finished" to true, "cancelled" to (end == JobEnd.CANCELLED), "error" to error))
      WorkService.refresh(app)
    }
    return true
  }

  fun cancelCompression(context: Context) {
    val c = compressor
    if (c != null) {
      c.cancelled = true
    } else if (!compressRunning) {
      // Stopping a job that was waiting.
      JobStore.clear(context.applicationContext)
      pausedReason = null
    }
  }

  /** Stops for now; the rest continues when the app opens or the user taps Resume. */
  fun pauseCompression(why: String) {
    compressor?.pauseReason = why
  }

  /** Why a saved job isn't running: "storage", "time", "error", "closed"; null when none waits. */
  fun waitingReason(context: Context): String? {
    if (compressRunning || !JobStore.exists(context)) return null
    return pausedReason ?: JobStore.state(context).paused ?: "closed"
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
      "currentVideo" to (p?.currentVideo ?: false),
      "itemPercent" to (p?.itemPercent ?: 0),
      "startedAt" to (p?.startedAt ?: 0L).toDouble(),
      "paused" to if (compressRunning) null else pausedReason,
    )
  }

  // ---- Staying awake ---------------------------------------------------------

  private var wakeLock: PowerManager.WakeLock? = null

  /**
   * A foreground service keeps the app alive but doesn't stop the processor from sleeping when
   * the screen goes off, which would freeze the job. The lock expires by itself if work stalls.
   */
  @Synchronized
  private fun keepAwake(context: Context) {
    try {
      val lock = wakeLock ?: (context.getSystemService(Context.POWER_SERVICE) as PowerManager)
        .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "KeepOrToss:work")
        .also {
          it.setReferenceCounted(false)
          wakeLock = it
        }
      lock.acquire(10 * 60 * 1000L)
    } catch (ignored: Exception) {
      // The job still runs while the screen is on.
    }
  }

  @Synchronized
  private fun letSleep() {
    try {
      if (wakeLock?.isHeld == true) wakeLock?.release()
    } catch (ignored: Exception) {}
  }

  /** Leftovers of jobs that were cut off (up to a whole video each). Recent files may be in use. */
  fun removeStaleTemp(context: Context) {
    if (compressRunning) return
    val old = System.currentTimeMillis() - 60 * 60 * 1000L
    val temp = context.cacheDir.listFiles().orEmpty().filter { it.name.startsWith("compress-") || it.name.startsWith("copy-") } +
      File(context.cacheDir, "ImageManipulator").listFiles().orEmpty().toList()
    for (f in temp) if (f.isFile && f.lastModified() < old) f.delete()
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

  fun plural(n: Int, one: String): String = "${String.format("%,d", n)} $one${if (n == 1) "" else "s"}"

  fun formatBytes(bytes: Long): String {
    val b = bytes.toDouble()
    return when {
      b >= 1e9 -> String.format("%.2f GB", b / 1e9)
      b >= 1e6 -> String.format("%.1f MB", b / 1e6)
      b >= 1e3 -> String.format("%.0f KB", b / 1e3)
      else -> "${bytes} B"
    }
  }

}
