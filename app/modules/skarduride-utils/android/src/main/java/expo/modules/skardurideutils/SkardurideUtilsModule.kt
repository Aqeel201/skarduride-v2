package expo.modules.skardurideutils

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.media.Ringtone
import android.media.RingtoneManager
import android.media.ToneGenerator
import android.os.Build
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

// Small helpers for the commission payment screen: copy text, and open another installed app
// (Easypaisa) by its package name. v2.3 P4: in-app call audio (earpiece / speaker, call mode), ringtone for an
// incoming call and the "ringing" tone for an outgoing one.
class SkardurideUtilsModule : Module() {
  private var ringtone: Ringtone? = null
  private var ringback: ToneGenerator? = null

  private fun audio(): AudioManager? =
    appContext.reactContext?.getSystemService(Context.AUDIO_SERVICE) as? AudioManager

  override fun definition() = ModuleDefinition {
    Name("SkardurideUtils")

    Function("isAppInstalled") { pkg: String ->
      val ctx = appContext.reactContext ?: return@Function false
      ctx.packageManager.getLaunchIntentForPackage(pkg) != null
    }

    // In-app updater (Rider 2.3.4 / Captain 1.1.4): may this app open the package installer?
    // Android 8+ asks the user once per app ("Install unknown apps"); older versions use the global setting.
    Function("canInstallPackages") {
      val ctx = appContext.reactContext ?: return@Function true
      if (Build.VERSION.SDK_INT >= 26) ctx.packageManager.canRequestPackageInstalls() else true
    }

    AsyncFunction("launchApp") { pkg: String ->
      val ctx: Context = appContext.currentActivity ?: appContext.reactContext ?: return@AsyncFunction false
      val intent = ctx.packageManager.getLaunchIntentForPackage(pkg) ?: return@AsyncFunction false
      intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      ctx.startActivity(intent)
      true
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("copyText") { text: String ->
      val ctx = appContext.reactContext ?: return@AsyncFunction false
      val cm = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
      cm.setPrimaryClip(ClipData.newPlainText("SkarduRide", text))
      true
    }.runOnQueue(Queues.MAIN)

    // active = true: voice-call mode, sound from the earpiece (speaker = false) or the loudspeaker.
    // active = false: back to normal media mode after the call.
    AsyncFunction("setCallAudio") { active: Boolean, speaker: Boolean ->
      val am = audio() ?: return@AsyncFunction false
      if (active) {
        am.mode = AudioManager.MODE_IN_COMMUNICATION
        if (Build.VERSION.SDK_INT >= 31) {
          val want = if (speaker) AudioDeviceInfo.TYPE_BUILTIN_SPEAKER else AudioDeviceInfo.TYPE_BUILTIN_EARPIECE
          val dev = am.availableCommunicationDevices.firstOrNull { it.type == want }
          if (dev != null) am.setCommunicationDevice(dev) else {
            @Suppress("DEPRECATION")
            am.isSpeakerphoneOn = speaker
          }
        } else {
          @Suppress("DEPRECATION")
          am.isSpeakerphoneOn = speaker
        }
      } else {
        if (Build.VERSION.SDK_INT >= 31) am.clearCommunicationDevice()
        @Suppress("DEPRECATION")
        am.isSpeakerphoneOn = false
        am.mode = AudioManager.MODE_NORMAL
      }
      true
    }.runOnQueue(Queues.MAIN)

    // Incoming call: the phone's own ringtone (follows its ringer volume / silent mode), looping.
    AsyncFunction("startRingtone") {
      val ctx = appContext.reactContext ?: return@AsyncFunction false
      ringtone?.stop()
      val uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE) ?: return@AsyncFunction false
      val r = RingtoneManager.getRingtone(ctx, uri) ?: return@AsyncFunction false
      if (Build.VERSION.SDK_INT >= 28) r.isLooping = true
      r.play()
      ringtone = r
      true
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("stopRingtone") {
      ringtone?.stop()
      ringtone = null
      true
    }.runOnQueue(Queues.MAIN)

    // Outgoing call: the classic "tring tring" ringback tone while the other phone rings.
    AsyncFunction("startRingback") {
      ringback?.release()
      val tg = try { ToneGenerator(AudioManager.STREAM_VOICE_CALL, 70) } catch (e: RuntimeException) { null } ?: return@AsyncFunction false
      tg.startTone(ToneGenerator.TONE_SUP_RINGTONE)
      ringback = tg
      true
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("stopRingback") {
      ringback?.stopTone()
      ringback?.release()
      ringback = null
      true
    }.runOnQueue(Queues.MAIN)

    OnDestroy {
      ringtone?.stop()
      ringback?.release()
    }
  }
}
