package app.parsiword.mobile

import android.content.Intent
import android.content.pm.ShortcutInfo
import android.content.pm.ShortcutManager
import android.graphics.drawable.Icon
import android.os.Build
import android.os.Bundle
import java.util.concurrent.ConcurrentLinkedQueue
import android.graphics.Color
import android.view.View
import androidx.activity.enableEdgeToEdge
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  companion object { const val QUICK_NOTE = "app.parsiword.mobile.QUICK_NOTE" }

  private val incomingDocuments = ConcurrentLinkedQueue<Intent>()

  fun takeIncomingDocument(): Intent? = incomingDocuments.poll()

  private fun receiveDocument(intent: Intent?) {
    if (intent != null && (intent.action == Intent.ACTION_VIEW || intent.action == Intent.ACTION_SEND || intent.action == QUICK_NOTE)) {
      incomingDocuments.add(intent)
    }
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    receiveDocument(intent)
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    if (getSharedPreferences("privacy-v1", MODE_PRIVATE).getBoolean("secure", false)) window.addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)
    super.onCreate(savedInstanceState)
    if (savedInstanceState == null) receiveDocument(intent)
    if (Build.VERSION.SDK_INT >= 25) {
      runCatching {
        getSystemService(ShortcutManager::class.java)?.addDynamicShortcuts(listOf(
          ShortcutInfo.Builder(this, "quick-note")
            .setShortLabel(getString(R.string.shortcut_quick_note))
            .setIcon(Icon.createWithResource(this, R.mipmap.ic_launcher))
            .setIntent(Intent(QUICK_NOTE).setClass(this, MainActivity::class.java))
            .build()
        ))
      }
    }
    // Keep the editor and export controls clear of Android's status/navigation bars.
    val content = findViewById<View>(android.R.id.content)
    content.setBackgroundColor(Color.parseColor("#f5f7f6"))
    val paddedInsets = WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
    ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
      val bars = insets.getInsets(paddedInsets)
      view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
      // The WebView is already inside this safe rectangle. Passing the same
      // bars/cutout on would add them again through CSS safe-area-inset-*.
      // Consume only that padding; keyboard insets must still reach children.
      WindowInsetsCompat.Builder(insets)
        .setInsets(paddedInsets, Insets.NONE)
        .setInsetsIgnoringVisibility(paddedInsets, Insets.NONE)
        .setDisplayCutout(null)
        .setInsets(WindowInsetsCompat.Type.ime(), insets.getInsets(WindowInsetsCompat.Type.ime()))
        .build()
    }
    WindowCompat.getInsetsController(window, window.decorView).apply {
      isAppearanceLightStatusBars = true
      isAppearanceLightNavigationBars = true
    }
    ViewCompat.requestApplyInsets(content)
  }
}
