package expo.modules.devicestorage

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.net.Uri
import android.provider.MediaStore

/** A weekly "you took N photos, review them?" notification. Off as soon as the user turns it off. */
class ReminderJob : JobService() {
  override fun onStartJob(params: JobParameters?): Boolean {
    val app = applicationContext
    Thread {
      try {
        val (photos, photoBytes) = newItems(app, MediaStore.Images.Media.EXTERNAL_CONTENT_URI)
        val (videos, videoBytes) = newItems(app, MediaStore.Video.Media.EXTERNAL_CONTENT_URI)
        if (photos + videos >= MIN_NEW) {
          val what = listOf(photos to "photo", videos to "video").filter { it.first > 0 }.joinToString(" and ") { (n, one) -> BackgroundWork.plural(n, one) }
          WorkService.notifyInfo(
            app, NOTIFICATION_ID, "$what added this week",
            "They take up ${BackgroundWork.formatBytes(photoBytes + videoBytes)}. Swipe through them while you still remember what's worth keeping.",
            R.drawable.ic_notify_photos, "decks",
          )
        }
      } catch (ignored: Exception) {
        // No photo access any more, for example.
      } finally {
        jobFinished(params, false)
      }
    }.start()
    return true
  }

  override fun onStopJob(params: JobParameters?): Boolean = false

  /** How many were added in the last week, and their size. */
  private fun newItems(context: Context, uri: Uri): Pair<Int, Long> {
    val since = (System.currentTimeMillis() - WEEK_MS) / 1000
    var bytes = 0L
    var n = 0
    context.contentResolver.query(
      uri, arrayOf(MediaStore.MediaColumns.SIZE), "${MediaStore.MediaColumns.DATE_ADDED} > ?", arrayOf(since.toString()), null
    )?.use { c ->
      n = c.count
      while (c.moveToNext()) bytes += c.getLong(0)
    }
    return n to bytes
  }

  companion object {
    private const val JOB_ID = 7421
    private const val NOTIFICATION_ID = 7404
    private const val MIN_NEW = 20
    private const val WEEK_MS = 7L * 24 * 60 * 60 * 1000

    fun set(context: Context, on: Boolean) {
      val js = context.getSystemService(Context.JOB_SCHEDULER_SERVICE) as JobScheduler
      if (!on) {
        js.cancel(JOB_ID)
        return
      }
      // Scheduling again would restart the week each time the app opens.
      if (js.allPendingJobs.any { it.id == JOB_ID }) return
      js.schedule(
        JobInfo.Builder(JOB_ID, ComponentName(context, ReminderJob::class.java))
          .setPeriodic(WEEK_MS)
          .setPersisted(true)
          .build()
      )
    }
  }
}
