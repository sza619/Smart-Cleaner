package expo.modules.devicestorage

import android.app.ActivityManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.drawable.Icon
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper

/**
 * Keeps the app running while a long job (file scan, compression) works, and shows its progress
 * as a notification. The job itself runs in [BackgroundWork]; this only mirrors its state.
 */
class WorkService : Service() {
  private val handler = Handler(Looper.getMainLooper())
  private var lastUpdate = 0L
  private var pending = false

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    instance = this
    ensureChannels(this)
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_STOP) BackgroundWork.pauseCompression("user")
    // No intent: Android closed the app and is now restarting this service. Carry on.
    val resume = intent == null || intent.action == ACTION_RESUME
    val n = buildProgress(this)
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        startForeground(PROGRESS_ID, n, serviceType(resume || BackgroundWork.compressRunning))
      } else {
        startForeground(PROGRESS_ID, n)
      }
    } catch (e: Exception) {
      // Not allowed right now (for example restarted from the background): a job started from the
      // app still runs while it's open; a saved one waits for the user.
      WorkLog.add(this, "Background service refused: ${e.javaClass.simpleName}")
      if (!BackgroundWork.anyRunning) showPaused(this)
      stopSelf()
      return START_NOT_STICKY
    }
    manager(this).cancel(PAUSED_ID)
    if (resume) BackgroundWork.resumeCompression(this)
    if (!BackgroundWork.anyRunning) finish()
    // Sticky: if the phone runs out of memory and closes the app, Android starts it again.
    return if (BackgroundWork.compressRunning) START_STICKY else START_NOT_STICKY
  }

  /**
   * Android 15+ allows about 6 hours a day in the background. The job is saved and continues
   * when the app is opened (which also resets the limit) or the user taps Resume.
   */
  override fun onTimeout(startId: Int, fgsType: Int) {
    WorkLog.add(this, "Android's background time limit was reached")
    BackgroundWork.cancelFileScan()
    BackgroundWork.pauseCompression("time")
    finish()
  }

  override fun onDestroy() {
    handler.removeCallbacksAndMessages(null)
    if (instance === this) instance = null
    super.onDestroy()
  }

  private fun update() {
    if (!BackgroundWork.anyRunning) {
      finish()
      return
    }
    val now = System.currentTimeMillis()
    val wait = UPDATE_MS - (now - lastUpdate)
    if (wait > 0) {
      if (!pending) {
        pending = true
        handler.postDelayed({
          pending = false
          update()
        }, wait)
      }
      return
    }
    lastUpdate = now
    try {
      manager(this).notify(PROGRESS_ID, buildProgress(this))
    } catch (ignored: Exception) {
      // Notifications turned off.
    }
  }

  private fun finish() {
    handler.removeCallbacksAndMessages(null)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
      stopForeground(STOP_FOREGROUND_REMOVE)
    } else {
      @Suppress("DEPRECATION")
      stopForeground(true)
    }
    showDone(this)
    if (!BackgroundWork.compressRunning) showPaused(this)
    stopSelf()
  }

  companion object {
    private const val CHANNEL_PROGRESS = "work-progress"
    private const val CHANNEL_DONE = "work-done"
    private const val PROGRESS_ID = 7401
    private const val DONE_ID = 7402
    private const val PAUSED_ID = 7403
    private const val ACTION_RESUME = "expo.modules.devicestorage.RESUME"
    private const val ACTION_STOP = "expo.modules.devicestorage.PAUSE"
    private const val UPDATE_MS = 700L
    private const val ACCENT = 0xFF6A4DF0.toInt()

    @Volatile private var instance: WorkService? = null

    private fun serviceType(compressing: Boolean): Int {
      val sync = ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
      return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM && compressing) {
        ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROCESSING
      } else sync
    }

    fun start(context: Context) {
      val intent = Intent(context, WorkService::class.java)
      try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(intent) else context.startService(intent)
      } catch (e: Exception) {
        // Starting a foreground service isn't allowed right now; the job runs while the app is open.
        WorkLog.add(context, "Background service couldn't start: ${e.javaClass.simpleName}")
      }
    }

    fun refresh(context: Context) {
      val s = instance
      if (s != null) {
        s.handler.post { s.update() }
      } else if (!BackgroundWork.anyRunning) {
        // No service (it couldn't start): still tell the user the job finished.
        showDone(context)
        showPaused(context)
      }
    }

    /** The result, unless the app is on screen: it's already showing it there. */
    private fun showDone(context: Context) {
      val f = BackgroundWork.lastFinished ?: return
      BackgroundWork.lastFinished = null
      val me = ActivityManager.RunningAppProcessInfo()
      ActivityManager.getMyMemoryState(me)
      if (me.importance <= ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND) return
      notifyInfo(context, DONE_ID, f.title, f.text, R.drawable.ic_notify_done, f.screen)
    }

    /** "Paused" with a Resume button, when a saved job is waiting. */
    private fun showPaused(context: Context) {
      val why = BackgroundWork.waitingReason(context) ?: return
      val state = JobStore.state(context)
      val text = when (why) {
        "storage" -> "Your phone is almost full. Tap to empty the app's trash, then resume."
        "time" -> "Android limits long background work. Tap Resume to carry on."
        "user" -> "What's done so far is saved. Resume whenever you like."
        else -> "It stopped early. Tap Resume to carry on where it left off."
      }
      val saved = if (state.saved > 0) "${BackgroundWork.formatBytes(state.saved)} smaller so far. " else ""
      notifyInfo(
        context, PAUSED_ID, "Compression paused: ${state.cursor} of ${JobStore.items(context).size} done", saved + text,
        R.drawable.ic_notify_pause, if (why == "storage") "trash" else "compressing",
        action(context, "Resume", R.drawable.ic_notify_compress, ACTION_RESUME, 1),
      )
    }

    private fun action(context: Context, label: String, icon: Int, action: String, code: Int): Notification.Action {
      val intent = Intent(context, WorkService::class.java).setAction(action)
      val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
      val pending = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        PendingIntent.getForegroundService(context, code, intent, flags)
      } else {
        PendingIntent.getService(context, code, intent, flags)
      }
      return Notification.Action.Builder(Icon.createWithResource(context, icon), label, pending).build()
    }

    /** A one-off message that opens `screen` in the app. */
    fun notifyInfo(context: Context, id: Int, title: String, text: String, icon: Int, screen: String, action: Notification.Action? = null) {
      ensureChannels(context)
      val b = builder(context, CHANNEL_DONE, icon, screen)
        .setContentTitle(title)
        .setContentText(text)
        .setStyle(Notification.BigTextStyle().bigText(text))
        .setOnlyAlertOnce(true)
        .setAutoCancel(true)
      if (action != null) b.addAction(action)
      try {
        manager(context).notify(id, b.build())
      } catch (ignored: Exception) {
        // Notifications turned off.
      }
    }

    private fun manager(context: Context) = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

    private fun ensureChannels(context: Context) {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
      val m = manager(context)
      if (m.getNotificationChannel(CHANNEL_PROGRESS) == null) {
        m.createNotificationChannel(
          NotificationChannel(CHANNEL_PROGRESS, "Cleanup progress", NotificationManager.IMPORTANCE_LOW).apply {
            description = "Progress of file scans and compression"
            setShowBadge(false)
          }
        )
      }
      if (m.getNotificationChannel(CHANNEL_DONE) == null) {
        m.createNotificationChannel(
          NotificationChannel(CHANNEL_DONE, "Cleanup finished", NotificationManager.IMPORTANCE_DEFAULT).apply {
            description = "Tells you when a file scan or compression finishes"
          }
        )
      }
    }

    /** Opens one of the app's screens through its link scheme ("scheme" in app.json). */
    private fun open(context: Context, screen: String): PendingIntent {
      val intent = Intent(Intent.ACTION_VIEW, Uri.parse("keeportoss://$screen"))
        .setPackage(context.packageName)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
      return PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }

    private fun builder(context: Context, channel: String, icon: Int, screen: String): Notification.Builder {
      val b = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) Notification.Builder(context, channel)
      else {
        @Suppress("DEPRECATION")
        Notification.Builder(context)
      }
      return b.setSmallIcon(icon).setColor(ACCENT).setContentIntent(open(context, screen))
    }

    private fun buildProgress(context: Context): Notification {
      val c = BackgroundWork.compress
      val f = BackgroundWork.fileScan
      val b = when {
        BackgroundWork.compressRunning && c != null -> {
          // Videos take minutes each, so progress inside the current one counts too.
          val steps = c.total * 100
          val at = minOf(steps, c.done * 100 + c.itemPercent)
          val now = if (c.currentVideo) "Video ${c.itemPercent}% done" else null
          val saved = if (c.saved > 0) "${BackgroundWork.formatBytes(c.saved)} smaller so far" else null
          val b = builder(context, CHANNEL_PROGRESS, R.drawable.ic_notify_compress, "compressing")
            .setContentTitle("Compressing ${minOf(c.done + 1, c.total)} of ${c.total}")
            .setContentText(listOfNotNull(saved, now).joinToString(" · ").ifEmpty { "Copies are saved next to the originals" })
            .setProgress(steps, at, steps == 0)
            .addAction(action(context, "Pause", R.drawable.ic_notify_pause, ACTION_STOP, 2))
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) b.setSubText(etaText(c.runStartedAt, c.done - c.runDone, c.total - c.done))
          // File scans are often done in seconds: Android waits a little before showing those.
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) b.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
          b
        }
        BackgroundWork.fileScanRunning && f != null -> {
          val counting = f.phase == "index" || f.estimate <= 0
          val pct = if (f.estimate > 0) minOf(99L, f.checked * 100 / f.estimate).toInt() else 0
          val found = BackgroundWork.plural(f.found, "file") + " worth a look"
          builder(context, CHANNEL_PROGRESS, R.drawable.ic_notify_files, "files")
            .setContentTitle(if (f.phase == "hash") "Comparing files to find duplicates" else "Checking your phone for clutter")
            .setContentText(
              when {
                counting -> "Making a list of your files"
                f.phase == "hash" -> "${f.checked} of ${f.estimate} compared · $found"
                else -> "$pct% checked · $found"
              }
            )
            .setProgress(100, pct, counting)
        }
        else -> builder(context, CHANNEL_PROGRESS, R.drawable.ic_notify_done, "").setContentTitle("Finishing up").setProgress(0, 0, true)
      }
      return b.setOngoing(true).setOnlyAlertOnce(true).setShowWhen(false).build()
    }

    private fun etaText(startedAt: Long, done: Int, remaining: Int): String? {
      if (done < 3) return null
      val elapsed = System.currentTimeMillis() - startedAt
      val left = elapsed / done * remaining
      val min = left / 60000
      return if (min < 1) "Less than a minute left" else "About $min min left"
    }
  }
}
