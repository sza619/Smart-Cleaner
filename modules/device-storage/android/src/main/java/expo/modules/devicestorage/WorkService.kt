package expo.modules.devicestorage

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.drawable.Icon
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
    BackgroundWork.lastFinished?.let { text ->
      BackgroundWork.lastFinished = null
      try {
        manager(this).notify(DONE_ID, buildDone(this, text))
      } catch (ignored: Exception) {}
    }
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
        BackgroundWork.lastFinished?.let { text ->
          BackgroundWork.lastFinished = null
          ensureChannels(context)
          try {
            manager(context).notify(DONE_ID, buildDone(context, text))
          } catch (ignored: Exception) {}
        }
        showPaused(context)
      }
    }

    /** "Paused" with a Resume button, when a saved job is waiting. */
    private fun showPaused(context: Context) {
      val why = BackgroundWork.waitingReason(context) ?: return
      val state = JobStore.state(context)
      val text = when (why) {
        "storage" -> "Your phone is almost full. Empty the app's trash, then resume."
        "time" -> "Android limits long background work. Tap Resume to carry on."
        "user" -> "Everything done so far is saved."
        else -> "It stopped early. Tap Resume to carry on where it left off."
      }
      ensureChannels(context)
      val b = builder(context, CHANNEL_DONE)
        .setSmallIcon(icon(context))
        .setContentTitle("Compression paused after ${state.cursor}")
        .setContentText(text)
        .setStyle(Notification.BigTextStyle().bigText(text))
        .setOnlyAlertOnce(true)
        .setAutoCancel(true)
        .setContentIntent(openApp(context))
        .addAction(action(context, "Resume", ACTION_RESUME, 1))
      try {
        manager(context).notify(PAUSED_ID, b.build())
      } catch (ignored: Exception) {}
    }

    private fun action(context: Context, label: String, action: String, code: Int): Notification.Action {
      val intent = Intent(context, WorkService::class.java).setAction(action)
      val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
      val pending = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        PendingIntent.getForegroundService(context, code, intent, flags)
      } else {
        PendingIntent.getService(context, code, intent, flags)
      }
      return Notification.Action.Builder(Icon.createWithResource(context, icon(context)), label, pending).build()
    }

    /** Also used by the weekly reminder. */
    fun notifyInfo(context: Context, id: Int, title: String, text: String) {
      ensureChannels(context)
      try {
        manager(context).notify(
          id,
          builder(context, CHANNEL_DONE)
            .setSmallIcon(icon(context))
            .setContentTitle(title)
            .setContentText(text)
            .setAutoCancel(true)
            .setContentIntent(openApp(context))
            .build()
        )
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

    private fun openApp(context: Context): PendingIntent? {
      val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return null
      launch.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
      return PendingIntent.getActivity(context, 0, launch, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }

    private fun builder(context: Context, channel: String): Notification.Builder =
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) Notification.Builder(context, channel)
      else {
        @Suppress("DEPRECATION")
        Notification.Builder(context)
      }

    private fun icon(context: Context): Int {
      val res = context.resources
      val id = res.getIdentifier("notification_icon", "drawable", context.packageName)
      return if (id != 0) id else android.R.drawable.stat_sys_download
    }

    private fun buildProgress(context: Context): Notification {
      val b = builder(context, CHANNEL_PROGRESS)
        .setSmallIcon(icon(context))
        .setOngoing(true)
        .setOnlyAlertOnce(true)
        .setContentIntent(openApp(context))
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) b.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
      val c = BackgroundWork.compress
      val f = BackgroundWork.fileScan
      when {
        BackgroundWork.compressRunning && c != null -> {
          // Videos take minutes each, so progress inside the current one counts too.
          val steps = c.total * 100
          val at = minOf(steps, c.done * 100 + c.itemPercent)
          val pct = if (steps > 0) (at.toLong() * 100 / steps).toInt() else 0
          b.setContentTitle("Compressing · $pct%")
            .setContentText("${c.done} of ${c.total} done · saved ${BackgroundWork.formatBytes(c.saved)}")
            .setProgress(steps, at, steps == 0)
            .addAction(action(context, "Pause", ACTION_STOP, 2))
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) b.setSubText(etaText(c.runStartedAt, c.done - c.runDone, c.total - c.done))
        }
        BackgroundWork.fileScanRunning && f != null -> {
          val indeterminate = f.phase == "index" || f.estimate <= 0
          val pct = if (f.estimate > 0) minOf(99L, f.checked * 100 / f.estimate).toInt() else 0
          b.setContentTitle(
            when {
              f.phase == "hash" -> "Looking for duplicate files · $pct%"
              indeterminate -> "Reading your file index…"
              else -> "Scanning files · $pct%"
            }
          )
            .setContentText(if (f.phase == "hash") "${f.found} files to review" else "${f.checked} items checked · ${f.found} to review")
            .setProgress(100, pct, indeterminate)
        }
        else -> b.setContentTitle("Finishing up…").setProgress(0, 0, true)
      }
      return b.build()
    }

    private fun etaText(startedAt: Long, done: Int, remaining: Int): String? {
      if (done < 3) return null
      val elapsed = System.currentTimeMillis() - startedAt
      val left = elapsed / done * remaining
      val min = left / 60000
      return if (min < 1) "Less than a minute left" else "About $min min left"
    }

    private fun buildDone(context: Context, text: String): Notification =
      builder(context, CHANNEL_DONE)
        .setSmallIcon(icon(context))
        .setContentTitle("Keep or Toss")
        .setContentText(text)
        .setAutoCancel(true)
        .setContentIntent(openApp(context))
        .build()
  }
}
