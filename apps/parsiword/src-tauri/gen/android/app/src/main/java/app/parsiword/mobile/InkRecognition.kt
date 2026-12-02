package app.parsiword.mobile

import com.google.mlkit.common.model.DownloadConditions
import com.google.mlkit.common.model.RemoteModelManager
import com.google.mlkit.vision.digitalink.recognition.*
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject

internal object InkRecognition {
    private fun model(language: String): DigitalInkRecognitionModel {
        require(language == "fa" || language == "en")
        val identifier = DigitalInkRecognitionModelIdentifier.fromLanguageTag(language) ?: error("INK_LANGUAGE_UNSUPPORTED")
        return DigitalInkRecognitionModel.builder(identifier).build()
    }
    fun download(invoke: Invoke, language: String) {
        try { RemoteModelManager.getInstance().download(model(language), DownloadConditions.Builder().build())
            .addOnSuccessListener { invoke.resolve() }.addOnFailureListener { invoke.reject("INK_MODEL_DOWNLOAD_FAILED") } }
        catch (_: Exception) { invoke.reject("INK_LANGUAGE_UNSUPPORTED") }
    }
    fun recognize(invoke: Invoke, language: String, body: String) {
        try {
            val model = model(language)
            val strokes = InkData.parse(body)
            // Erased and highlighted ink cannot be represented faithfully by ML Kit strokes.
            require((0 until strokes.length()).none { strokes.getJSONObject(it).getBoolean("erase") || strokes.getJSONObject(it).getBoolean("highlight") })
            val ink = Ink.builder()
            var clock = 0L
            for (i in 0 until strokes.length()) {
                val stroke = Ink.Stroke.builder(); val points = strokes.getJSONObject(i).getJSONArray("points")
                for (j in 0 until points.length()) {
                    val p = points.getJSONObject(j)
                    val first = points.getJSONObject(0).optDouble("time", 0.0)
                    val relative = (p.optDouble("time", j.toDouble()) - first).coerceIn(0.0, 3600000.0).toLong()
                    val time = maxOf(clock, i * 3600001L + relative); clock = time
                    stroke.addPoint(Ink.Point.create(p.getDouble("x").toFloat(), p.getDouble("y").toFloat(), time))
                }
                if (points.length() > 0) ink.addStroke(stroke.build())
            }
            RemoteModelManager.getInstance().isModelDownloaded(model).addOnSuccessListener { downloaded ->
                if (!downloaded) { invoke.reject("INK_MODEL_REQUIRED"); return@addOnSuccessListener }
                val recognizer = DigitalInkRecognition.getClient(DigitalInkRecognizerOptions.builder(model).build())
                recognizer.recognize(ink.build()).addOnSuccessListener { result ->
                    val candidates = JSArray(); result.candidates.take(5).forEach { candidates.put(it.text.take(10000)) }
                    invoke.resolve(JSObject().apply { put("candidates", candidates) })
                }.addOnFailureListener { invoke.reject("INK_RECOGNITION_FAILED") }.addOnCompleteListener { recognizer.close() }
            }.addOnFailureListener { invoke.reject("INK_MODEL_REQUIRED") }
        } catch (_: Exception) { invoke.reject("INK_INVALID") }
    }
}
