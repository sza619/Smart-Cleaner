package expo.modules.devicestorage

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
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
    val n = buildProgress(this)
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        startForeground(PROGRESS_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
      } else {
        startForeground(PROGRESS_ID, n)
      }
    } catch (e: Exception) {
      // Not allowed right now (for example started from the background): the job still runs
      // while the app is open, just without the notification.
      stopSelf()
      return START_NOT_STICKY
    }
    if (!BackgroundWork.anyRunning) finish()
    return START_NOT_STICKY
  }

  /** Android 15+ limits how long this kind of service may run per day. */
  override fun onTimeout(startId: Int, fgsType: Int) {
    BackgroundWork.cancelFileScan()
    BackgroundWork.cancelCompression()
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
    stopSelf()
  }

  companion object {
    private const val CHANNEL_PROGRESS = "work-progress"
    private const val CHANNEL_DONE = "work-done"
    private const val PROGRESS_ID = 7401
    private const val DONE_ID = 7402
    private const val UPDATE_MS = 700L

    @Volatile private var instance: WorkService? = null

    fun start(context: Context) {
      val intent = Intent(context, WorkService::class.java)
      try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(intent) else context.startService(intent)
      } catch (e: Exception) {
        // Starting a foreground service isn't allowed right now; the job runs while the app is open.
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
      }
    }

    private fun manager(context: Context) = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

    private fun ensureChannels(context: Context) {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
      val m = manager(context)
      if (m.getNotificationChannel(CHANNEL_PROGRESS) == null) {
        m.createNotificationChannel(
          NotificationChannel(CHANNEL_PROGRESS, "Cleanup progress", NotificationManager.IMPORTANCE_LOW).apply {
            description = "Progress of file scans and photo compression"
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
          val pct = if (c.total > 0) c.done * 100 / c.total else 0
          b.setContentTitle("Compressing photos · $pct%")
            .setContentText("${c.done} of ${c.total} photos · set ${minOf(c.setsDone + 1, c.sets)} of ${c.sets} · saved ${BackgroundWork.formatBytes(c.saved)}")
            .setProgress(c.total, c.done, c.total == 0)
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) b.setSubText(etaText(c.startedAt, c.done, c.total))
        }
        BackgroundWork.fileScanRunning && f != null -> {
          val indeterminate = f.phase == "index" || f.estimate <= 0
          val pct = if (f.estimate > 0) minOf(99L, f.checked * 100 / f.estimate).toInt() else 0
          b.setContentTitle(if (indeterminate) "Reading your file index…" else "Scanning files · $pct%")
            .setContentText("${f.checked} items checked · ${f.found} to review")
            .setProgress(100, pct, indeterminate)
        }
        else -> b.setContentTitle("Finishing up…").setProgress(0, 0, true)
      }
      return b.build()
    }

    private fun etaText(startedAt: Long, done: Int, total: Int): String? {
      if (done < 3) return null
      val elapsed = System.currentTimeMillis() - startedAt
      val left = elapsed / done * (total - done)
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
