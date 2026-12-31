package expo.modules.devicestorage

import android.content.Context
import org.json.JSONObject
import java.io.File

/** Where a saved compression job stands. */
internal data class JobState(
  /** Items finished so far; the next one to work on is at this index. */
  val cursor: Int = 0,
  val saved: Long = 0L,
  val startedAt: Long = 0L,
  /** How many times the item at `cursor` has been started. Above 1, the app died while on it. */
  val attempts: Int = 0,
  /** Why the job is waiting ("storage", "time"), or null. */
  val paused: String? = null,
  /** Copies saved so far. */
  val compressed: Int = 0,
)

/**
 * The compression queue on disk. Everything needed to carry on is written before each photo is
 * touched, so when Android closes the app (or it crashes) the job resumes exactly where it was.
 */
internal object JobStore {
  private fun queueFile(context: Context) = File(context.filesDir, "compress-queue.jsonl")
  private fun stateFile(context: Context) = File(context.filesDir, "compress-state.json")

  fun exists(context: Context): Boolean = queueFile(context).let { it.exists() && it.length() > 0 }

  /** Ids still to be worked on. */
  @Synchronized
  fun pendingIds(context: Context): List<String> = items(context).drop(state(context).cursor).map { it.id }

  /** Adds items that aren't waiting already, and returns the ones added. */
  @Synchronized
  fun append(context: Context, items: List<CompressItem>): List<CompressItem> {
    val seen = pendingIds(context).toHashSet()
    val fresh = items.filter { seen.add(it.id) }
    val sb = StringBuilder()
    for (i in fresh) {
      sb.append(
        JSONObject()
          .put("id", i.id)
          .put("set", i.set)
          .put("bytes", i.bytes)
          .put("video", i.video)
          .put("maxSide", i.maxSide)
          .put("quality", i.quality)
          .put("bitrate", i.bitrate)
          .put("worthIt", i.worthIt)
          .toString()
      ).append('\n')
    }
    queueFile(context).appendText(sb.toString())
    return fresh
  }

  @Synchronized
  fun items(context: Context): List<CompressItem> {
    val f = queueFile(context)
    if (!f.exists()) return emptyList()
    val out = ArrayList<CompressItem>()
    f.forEachLine { line ->
      if (line.isNotBlank()) {
        // A line cut off by a crash mid-write is skipped.
        try {
          out.add(CompressItem.from(JSONObject(line)))
        } catch (ignored: Exception) {}
      }
    }
    return out
  }

  @Synchronized
  fun state(context: Context): JobState {
    val f = stateFile(context)
    if (!f.exists()) return JobState()
    return try {
      val o = JSONObject(f.readText())
      JobState(
        o.optInt("cursor"),
        o.optLong("saved"),
        o.optLong("startedAt"),
        o.optInt("attempts"),
        if (o.isNull("paused")) null else o.optString("paused"),
        o.optInt("compressed"),
      )
    } catch (e: Exception) {
      JobState()
    }
  }

  @Synchronized
  fun saveState(context: Context, s: JobState) {
    try {
      writeAtomically(
        stateFile(context),
        JSONObject()
          .put("cursor", s.cursor)
          .put("saved", s.saved)
          .put("startedAt", s.startedAt)
          .put("attempts", s.attempts)
          .put("compressed", s.compressed)
          .put("paused", s.paused ?: JSONObject.NULL)
          .toString()
      )
    } catch (ignored: Exception) {
      // Out of space: the job still runs, it just can't resume from this exact point.
    }
  }

  @Synchronized
  fun clear(context: Context) {
    queueFile(context).delete()
    stateFile(context).delete()
  }
}
