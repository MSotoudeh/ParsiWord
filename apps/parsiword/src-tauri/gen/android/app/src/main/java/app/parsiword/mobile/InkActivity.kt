package app.parsiword.mobile

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.graphics.*
import android.os.Bundle
import android.util.AtomicFile
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.widget.*
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.concurrent.Executors
import kotlin.math.*

/** Native input never crosses the WebView bridge per point. Files avoid Binder payload limits. */
class InkActivity : Activity() {
    private lateinit var pad: Pad
    private lateinit var recovery: AtomicFile
    private lateinit var token: String
    private lateinit var session: String
    private val writer = Executors.newSingleThreadExecutor()
    private var returning = false
    private var exiting = false
    private val fa get() = resources.configuration.locales[0].language == "fa"
    private fun text(farsi: String, english: String) = if (fa) farsi else english
    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        if (getSharedPreferences("privacy-v1", MODE_PRIVATE).getBoolean("secure", false)) window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        token = intent.getStringExtra("token") ?: ""
        session = intent.getStringExtra("session") ?: ""
        if (!token.matches(Regex("[a-f0-9]{64}")) || !session.matches(Regex("[a-f0-9]{64}"))) { finish(); return }
        recovery = AtomicFile(File(filesDir, "native-ink/$session.json").apply { parentFile!!.mkdirs() })
        val input = runCatching { InkData.parse(File(cacheDir, "ink-$token.json").readText()) }.getOrElse { finish(); return }
        val layout = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(12, 12, 12, 12); setBackgroundColor(Color.WHITE) }
        androidx.core.view.ViewCompat.setOnApplyWindowInsetsListener(layout) { view, insets ->
            val bars = insets.getInsets(androidx.core.view.WindowInsetsCompat.Type.systemBars() or androidx.core.view.WindowInsetsCompat.Type.displayCutout())
            view.setPadding(12 + bars.left, 12 + bars.top, 12 + bars.right, 12 + bars.bottom)
            insets
        }
        val toolbar = LinearLayout(this)
        val scroll = HorizontalScrollView(this).apply { addView(toolbar) }
        pad = Pad(input)
        fun button(label: String, action: () -> Unit) { toolbar.addView(Button(this).apply { this.text = label; setOnClickListener { action() } }) }
        button(text("قلم", "Pen")) { pad.mode = 0 }
        button(text("هایلایتر", "Highlighter")) { pad.mode = 1 }
        button(text("پاک‌کن", "Eraser")) { pad.mode = 2 }
        button(text("بازگردانی", "Undo")) { pad.undo() }
        button(text("انجام دوباره", "Redo")) { pad.redo() }
        toolbar.addView(CheckBox(this).apply { text = text("رسم با انگشت", "Draw with touch"); setOnCheckedChangeListener { _, checked -> pad.touch = checked } })
        button(text("ثبت و بازگشت", "Save and return")) {
            closeDraft(true)
        }
        button(text("بازگشت با حفظ پیش‌نویس", "Keep draft and return")) { closeDraft(false) }
        layout.addView(scroll)
        layout.addView(TextView(this).apply { text = text("قلم: فشار و زاویه؛ دکمهٔ کناری: پاک‌کن. برای خروج از ثبت و بازگشت استفاده کنید.", "Pen pressure and tilt; side button erases. Use Save and return to keep changes."); setTextColor(Color.DKGRAY) })
        layout.addView(pad, LinearLayout.LayoutParams(-1, 0, 1f))
        setContentView(layout)
        androidx.core.view.ViewCompat.requestApplyInsets(layout)
        if (android.os.Build.VERSION.SDK_INT >= 33) onBackInvokedDispatcher.registerOnBackInvokedCallback(android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT) { closeDraft(false) }
        val previous = runCatching { InkData.parse(recovery.openRead().use { it.readBytes().toString(Charsets.UTF_8) }) }.getOrNull()
        if (previous != null && previous.toString() != input.toString()) AlertDialog.Builder(this)
            .setTitle(text("جوهر ناتمام پیدا شد", "Interrupted ink found"))
            .setMessage(text("نسخهٔ ناتمام خصوصی این طرح را بازیابی کنید یا با نسخهٔ فعلی شروع کنید.", "Resume the private interrupted version of this sketch, or use the current version."))
            .setPositiveButton(text("بازیابی", "Resume")) { _, _ -> pad.load(previous) }
            .setNegativeButton(text("نسخهٔ فعلی", "Use current")) { _, _ -> persist() }.show()
    }
    @Suppress("DEPRECATION")
    override fun onBackPressed() { closeDraft(false) }
    private fun closeDraft(accept: Boolean) {
        if (exiting) return
        exiting = true; pad.rollback(); val body = pad.data.toString()
        writer.execute {
            val saved = save(body)
            runOnUiThread {
                if (saved) { returning = true; if (accept) setResult(RESULT_OK, Intent().putExtra("token", token)); finish() }
                else exiting = false
            }
        }
    }
    private fun save(body: String): Boolean {
        var stream: java.io.FileOutputStream? = null
        return try { stream = recovery.startWrite(); stream.write(body.toByteArray(Charsets.UTF_8)); recovery.finishWrite(stream); true }
        catch (_: Exception) { recovery.failWrite(stream); runOnUiThread { Toast.makeText(this, text("ذخیره انجام نشد؛ دوباره ثبت کنید.", "Could not save. Try Save and return again."), Toast.LENGTH_LONG).show() }; false }
    }
    private fun persist() { val body = pad.data.toString(); writer.execute { save(body) } }
    override fun onPause() { if (::pad.isInitialized && !returning && !exiting) { pad.rollback(); persist() }; super.onPause() }
    override fun onDestroy() { writer.shutdown(); super.onDestroy() }
    private inner class Pad(initial: JSONArray) : View(this@InkActivity) {
        var data = initial; private var pending: JSONObject? = null; private var pointer = -1
        var mode = 0; var touch = false
        private val past = ArrayDeque<String>(); private val future = ArrayDeque<String>()
        private val bitmap = Bitmap.createBitmap(960, 480, Bitmap.Config.ARGB_8888)
        private val layer = Canvas(bitmap); private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { strokeCap = Paint.Cap.ROUND }
        private var hover: PointF? = null
        init { contentDescription = text("بوم بومی قلم", "Native ink canvas"); setLayerType(LAYER_TYPE_SOFTWARE, null); redraw() }
        fun load(value: JSONArray) { data = value; past.clear(); future.clear(); rollback(); redraw(); persist() }
        fun rollback() { pending = null; pointer = -1; invalidate() }
        fun undo() { if (past.isNotEmpty()) { future.addLast(data.toString()); data = JSONArray(past.removeLast()); redraw(); persist() } }
        fun redo() { if (future.isNotEmpty()) { past.addLast(data.toString()); data = JSONArray(future.removeLast()); redraw(); persist() } }
        private fun redraw() { bitmap.eraseColor(Color.TRANSPARENT); for (i in 0 until data.length()) drawStroke(layer, data.getJSONObject(i)); invalidate() }
        private fun drawStroke(canvas: Canvas, stroke: JSONObject) {
            val erase = stroke.getBoolean("erase"); val high = stroke.getBoolean("highlight")
            paint.xfermode = if (erase) PorterDuffXfermode(PorterDuff.Mode.CLEAR) else null
            paint.color = Color.parseColor(stroke.optString("color", "#123a47")); paint.alpha = if (high && !erase) 89 else 255
            val points = stroke.getJSONArray("points")
            for (i in 0 until points.length()) {
                val p = points.getJSONObject(i); val x = p.getDouble("x").toFloat(); val y = p.getDouble("y").toFloat()
                val size = if (erase) 34f else if (high) stroke.optDouble("width", 20.0).toFloat() else (stroke.optDouble("width", 3.0) * (.4 + 2 * p.getDouble("pressure") + p.getDouble("tilt"))).toFloat()
                paint.strokeWidth = size
                if (i == 0) canvas.drawCircle(x, y, size / 2, paint)
                else { val last = points.getJSONObject(i - 1); canvas.drawLine(last.getDouble("x").toFloat(), last.getDouble("y").toFloat(), x, y, paint) }
            }
            paint.xfermode = null; paint.alpha = 255
        }
        private fun geometry(): FloatArray { val scale = min(width / 960f, height / 480f); return floatArrayOf(scale, (width - 960 * scale) / 2, (height - 480 * scale) / 2) }
        override fun onDraw(canvas: Canvas) {
            super.onDraw(canvas); canvas.drawColor(Color.rgb(245, 247, 246)); val g = geometry(); if (g[0] <= 0) return
            canvas.save(); canvas.translate(g[1], g[2]); canvas.scale(g[0], g[0]); canvas.clipRect(0f, 0f, 960f, 480f); canvas.drawColor(Color.WHITE)
            // Erasing the live stroke must clear the committed bitmap in an isolated layer.
            val level = canvas.saveLayer(0f, 0f, 960f, 480f, null); canvas.drawBitmap(bitmap, 0f, 0f, null); pending?.let { drawStroke(canvas, it) }; canvas.restoreToCount(level)
            hover?.let { paint.color = Color.GRAY; paint.style = Paint.Style.STROKE; paint.strokeWidth = 1f; canvas.drawCircle(it.x, it.y, if (mode == 2) 17f else 5f, paint); paint.style = Paint.Style.FILL }; canvas.restore()
        }
        override fun onHoverEvent(event: MotionEvent): Boolean { val g = geometry(); hover = if (event.actionMasked == MotionEvent.ACTION_HOVER_EXIT || g[0] <= 0) null else PointF((event.x - g[1]) / g[0], (event.y - g[2]) / g[0]); invalidate(); return true }
        private fun add(event: MotionEvent, index: Int, historical: Int?) {
            val points = pending?.getJSONArray("points") ?: return
            if (points.length() >= 4000) return
            val g = geometry(); if (g[0] <= 0) return
            val x = if (historical == null) event.getX(index) else event.getHistoricalX(index, historical)
            val y = if (historical == null) event.getY(index) else event.getHistoricalY(index, historical)
            val pressure = if (historical == null) event.getPressure(index) else event.getHistoricalPressure(index, historical)
            val tilt = if (historical == null) event.getAxisValue(MotionEvent.AXIS_TILT, index) else event.getHistoricalAxisValue(MotionEvent.AXIS_TILT, index, historical)
            val orientation = if (historical == null) event.getAxisValue(MotionEvent.AXIS_ORIENTATION, index) else event.getHistoricalAxisValue(MotionEvent.AXIS_ORIENTATION, index, historical)
            val time = if (historical == null) event.eventTime else event.getHistoricalEventTime(historical)
            points.put(JSONObject().put("x", ((x - g[1]) / g[0]).coerceIn(0f, 960f)).put("y", ((y - g[2]) / g[0]).coerceIn(0f, 480f)).put("pressure", pressure.coerceIn(0f, 1f)).put("tilt", (tilt / (PI / 2)).coerceIn(0.0, 1.0)).put("orientation", orientation.toDouble().coerceIn(-PI, PI)).put("time", time))
        }
        override fun onTouchEvent(event: MotionEvent): Boolean {
            if (exiting) return true
            val action = event.actionMasked
            if (action == MotionEvent.ACTION_CANCEL || event.flags and MotionEvent.FLAG_CANCELED != 0 && event.getPointerId(event.actionIndex) == pointer) { rollback(); return true }
            if ((action == MotionEvent.ACTION_DOWN || action == MotionEvent.ACTION_POINTER_DOWN) && pending == null) {
                val g = geometry(); if (g[0] <= 0 || event.x < g[1] || event.x > g[1] + 960 * g[0] || event.y < g[2] || event.y > g[2] + 480 * g[0]) return true
                val index = event.actionIndex; val tool = event.getToolType(index)
                if (tool != MotionEvent.TOOL_TYPE_STYLUS && tool != MotionEvent.TOOL_TYPE_ERASER && !touch) return true
                if (data.length() >= 250 || (0 until data.length()).sumOf { data.getJSONObject(it).getJSONArray("points").length() } >= 96000) { Toast.makeText(context, text("ظرفیت این طرح پر است؛ طرح تازه بسازید.", "Sketch is full. Start a new sketch."), Toast.LENGTH_SHORT).show(); return true }
                pointer = event.getPointerId(index); hover = null
                pending = JSONObject().put("erase", mode == 2 || tool == MotionEvent.TOOL_TYPE_ERASER || event.buttonState and MotionEvent.BUTTON_STYLUS_PRIMARY != 0).put("highlight", mode == 1).put("color", if (mode == 1) "#bf8c08" else "#123a47").put("width", if (mode == 1) 20 else 3).put("points", JSONArray())
                add(event, index, null); parent.requestDisallowInterceptTouchEvent(true)
            } else if (pending != null) {
                val index = event.findPointerIndex(pointer); if (index < 0) { rollback(); return true }
                if (action == MotionEvent.ACTION_MOVE) { for (h in 0 until event.historySize) add(event, index, h); add(event, index, null) }
                if ((action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_POINTER_UP) && event.getPointerId(event.actionIndex) == pointer) {
                    add(event, index, null); past.addLast(data.toString()); while (past.size > 40 || past.size > 1 && past.sumOf { it.length } > 16 * 1024 * 1024) past.removeFirst(); future.clear(); data.put(pending); pending = null; pointer = -1; redraw(); persist()
                }
            }
            invalidate(); return true
        }
    }
}

internal object InkData {
    fun parse(body: String): JSONArray {
        require(body.length <= 8 * 1024 * 1024)
        val strokes = JSONArray(body); require(strokes.length() <= 250); var count = 0
        for (i in 0 until strokes.length()) {
            val s = strokes.getJSONObject(i); s.getBoolean("erase"); s.getBoolean("highlight")
            require(s.optString("color", "#123a47").matches(Regex("#[0-9a-fA-F]{6}"))); require(s.optDouble("width", 3.0) in 1.0..50.0)
            val points = s.getJSONArray("points"); count += points.length(); require(points.length() <= 4000 && count <= 100000)
            for (j in 0 until points.length()) { val p = points.getJSONObject(j); require(p.getDouble("x") in 0.0..960.0 && p.getDouble("y") in 0.0..480.0 && p.getDouble("pressure") in 0.0..1.0 && p.getDouble("tilt") in 0.0..1.0); if (p.has("orientation")) require(p.getDouble("orientation") in -PI..PI); if (p.has("time")) require(p.getDouble("time").isFinite() && p.getDouble("time") >= 0) }
        }
        return strokes
    }
}
