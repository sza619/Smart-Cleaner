package expo.modules.devicestorage

import android.content.Context
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Handler
import android.os.HandlerThread
import androidx.annotation.OptIn
import androidx.media3.common.Effect
import androidx.media3.common.MediaItem
import androidx.media3.common.Metadata
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.util.UnstableApi
import androidx.media3.container.Mp4LocationData
import androidx.media3.container.Mp4TimestampData
import androidx.media3.effect.Presentation
import androidx.media3.transformer.Composition
import androidx.media3.transformer.DefaultEncoderFactory
import androidx.media3.transformer.EditedMediaItem
import androidx.media3.transformer.Effects
import androidx.media3.transformer.ExportException
import androidx.media3.transformer.ExportResult
import androidx.media3.transformer.InAppMp4Muxer
import androidx.media3.transformer.ProgressHolder
import androidx.media3.transformer.Transformer
import androidx.media3.transformer.VideoEncoderSettings
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference

/**
 * Re-encodes a video at a lower bitrate (and at most `shortSide` lines) with the phone's hardware
 * encoder. The recording date and place are written into the new file.
 */
@OptIn(UnstableApi::class)
internal class VideoShrinker(private val context: Context) {
  class Info(val width: Int, val height: Int, val durationMs: Long, val bitrate: Long, val lat: Float?, val lon: Float?)

  class Cancelled : Exception("Cancelled")

  fun info(uri: Uri, bytes: Long): Info {
    val r = MediaMetadataRetriever()
    try {
      r.setDataSource(context, uri)
      fun num(key: Int) = r.extractMetadata(key)?.toLongOrNull() ?: 0L
      val duration = num(MediaMetadataRetriever.METADATA_KEY_DURATION)
      var bitrate = num(MediaMetadataRetriever.METADATA_KEY_BITRATE)
      if (bitrate <= 0 && duration > 0) bitrate = bytes * 8000 / duration
      // ISO 6709, e.g. "+12.9716+077.5946/".
      val place = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_LOCATION)?.let { LOCATION.find(it) }
      return Info(
        num(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH).toInt(),
        num(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT).toInt(),
        duration,
        bitrate,
        place?.groupValues?.get(1)?.toFloatOrNull(),
        place?.groupValues?.get(2)?.toFloatOrNull(),
      )
    } finally {
      r.release()
    }
  }

  /** Blocks until done. Throws [Cancelled] when `cancelled` turns true, or the encoder's error. */
  fun shrink(
    source: Uri,
    info: Info,
    out: File,
    shortSide: Int,
    bitrate: Int,
    takenMs: Long,
    cancelled: () -> Boolean,
    onProgress: (Int) -> Unit,
  ) {
    val thread = HandlerThread("keep-or-toss-video").apply { start() }
    val handler = Handler(thread.looper)
    val finished = CountDownLatch(1)
    val error = AtomicReference<Throwable?>(null)
    val percent = AtomicInteger(0)
    var transformer: Transformer? = null
    try {
      handler.post {
        try {
          val metadata = InAppMp4Muxer.MetadataProvider { entries ->
            if (takenMs > 0) {
              entries.removeAll { it is Mp4TimestampData }
              val t = Mp4TimestampData.unixTimeToMp4TimeSeconds(takenMs)
              entries.add(Mp4TimestampData(t, t))
            }
            if (info.lat != null && info.lon != null) {
              entries.removeAll { it is Mp4LocationData }
              entries.add(Mp4LocationData(info.lat, info.lon))
            }
          }
          val t = Transformer.Builder(context)
            .setLooper(thread.looper)
            .setEncoderFactory(
              DefaultEncoderFactory.Builder(context)
                .setRequestedVideoEncoderSettings(VideoEncoderSettings.Builder().setBitrate(bitrate).build())
                .setEnableFallback(true)
                .build()
            )
            .setMuxerFactory(InAppMp4Muxer.Factory(metadata))
            .addListener(object : Transformer.Listener {
              override fun onCompleted(composition: Composition, exportResult: ExportResult) {
                finished.countDown()
              }

              override fun onError(composition: Composition, exportResult: ExportResult, exportException: ExportException) {
                error.set(exportException)
                finished.countDown()
              }
            })
            .build()
          transformer = t
          val effects = ArrayList<Effect>()
          // Never scale up.
          if (minOf(info.width, info.height) > shortSide) effects.add(Presentation.createForShortSide(shortSide))
          val item = EditedMediaItem.Builder(MediaItem.fromUri(source))
            .setEffects(Effects(emptyList<AudioProcessor>(), effects))
            .build()
          t.start(item, out.absolutePath)
        } catch (e: Throwable) {
          error.set(e)
          finished.countDown()
        }
      }
      val holder = ProgressHolder()
      var last = -1
      var lastMove = System.currentTimeMillis()
      while (!finished.await(500, TimeUnit.MILLISECONDS)) {
        if (cancelled()) throw Cancelled()
        handler.post {
          try {
            if (transformer?.getProgress(holder) == Transformer.PROGRESS_STATE_AVAILABLE) percent.set(holder.progress)
          } catch (ignored: Exception) {}
        }
        val p = percent.get()
        val now = System.currentTimeMillis()
        if (p != last) {
          last = p
          lastMove = now
        } else if (now - lastMove > STALL_MS) {
          throw IllegalStateException("The video encoder stopped responding")
        }
        onProgress(p)
      }
      error.get()?.let { throw it }
    } finally {
      // Releases the encoder; does nothing when the export already finished.
      val closed = CountDownLatch(1)
      handler.post {
        try {
          transformer?.cancel()
        } catch (ignored: Exception) {
        } finally {
          closed.countDown()
        }
      }
      closed.await(5, TimeUnit.SECONDS)
      thread.quitSafely()
    }
  }

  private companion object {
    const val STALL_MS = 120_000L
    val LOCATION = Regex("([+-]\\d+(?:\\.\\d+)?)([+-]\\d+(?:\\.\\d+)?)")
  }
}
