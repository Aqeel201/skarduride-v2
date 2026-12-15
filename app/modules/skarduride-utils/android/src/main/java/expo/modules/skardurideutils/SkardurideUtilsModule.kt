package expo.modules.skardurideutils

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

// Small helpers for the commission payment screen: copy text, and open another installed app
// (Easypaisa) by its package name.
class SkardurideUtilsModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("SkardurideUtils")

    Function("isAppInstalled") { pkg: String ->
      val ctx = appContext.reactContext ?: return@Function false
      ctx.packageManager.getLaunchIntentForPackage(pkg) != null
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
  }
}
