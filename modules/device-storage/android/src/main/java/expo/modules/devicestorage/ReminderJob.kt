package expo.modules.devicestorage

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.provider.MediaStore

/** A weekly "you took N photos, review them?" notification. Off as soon as the user turns it off. */
class ReminderJob : JobService() {
  override fun onStartJob(params: JobParameters?): Boolean {
    val app = applicationContext
    Thread {
      try {
        val count = newItems(app)
        if (count >= MIN_NEW) {
          WorkService.notifyInfo(app, NOTIFICATION_ID, "$count new photos and videos this week", "Swipe through them now while it's quick?")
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

  private fun newItems(context: Context): Int {
    val since = System.currentTimeMillis() / 1000 - WEEK_MS / 1000
    var n = 0
    for (uri in arrayOf(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, MediaStore.Video.Media.EXTERNAL_CONTENT_URI)) {
      context.contentResolver.query(
        uri, arrayOf(MediaStore.MediaColumns._ID), "${MediaStore.MediaColumns.DATE_ADDED} > ?", arrayOf(since.toString()), null
      )?.use { n += it.count }
    }
    return n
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
