package app.parsiword.mobile

import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Process
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.OpenableColumns
import android.util.Base64
import androidx.activity.result.ActivityResult
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.UUID
import org.json.JSONObject
import java.util.concurrent.Executors

@InvokeArg
class SaveDocumentArgs {
    lateinit var id: String
    lateinit var base: String
    lateinit var body: String
}

@InvokeArg
class OpenNotebookFileArgs { lateinit var id: String; var selection: String = "" }

@InvokeArg
class NotebookJsonArgs { lateinit var body: String; lateinit var selection: String }
@InvokeArg
class NotebookSelectionArgs { lateinit var selection: String }

@InvokeArg
class NativeInkArgs { lateinit var body: String; lateinit var session: String }
@InvokeArg
class InkLanguageArgs { lateinit var language: String }
@InvokeArg
class RecognizeInkArgs { lateinit var language: String; lateinit var body: String }
@InvokeArg
class InkSessionArgs { lateinit var session: String }
@InvokeArg
class PrivacyArgs { var enabled: Boolean = false }

@TauriPlugin
class DocumentPlugin(private val activity: Activity) : Plugin(activity) {
    private val resolver = activity.contentResolver
    private val savedSources = activity.getSharedPreferences("document-sources-v1", android.content.Context.MODE_PRIVATE)
    private val notebooks = NotebookSessions<NotebookOps>()
    private val sources = LinkedHashMap<String, Uri>()
    private val io = Executors.newSingleThreadExecutor()

    @Command
    fun captureInk(invoke: Invoke) {
        io.execute { try {
            val args = invoke.parseArgs(NativeInkArgs::class.java); require(args.session.length in 1..220)
            val strokes = InkData.parse(args.body)
            val session = inkSession(args.session)
            val token = session
            File(activity.cacheDir, "ink-$token.json").writeText(strokes.toString())
            activity.runOnUiThread { startActivityForResult(invoke, Intent(activity, InkActivity::class.java).putExtra("token", token).putExtra("session", session), "inkCaptured") }
        } catch (_: Exception) { invoke.reject("INK_INVALID") } }
    }
    @ActivityCallback
    fun inkCaptured(invoke: Invoke, result: ActivityResult) {
        io.execute {
            var input: File? = null
            try {
                val args = invoke.parseArgs(NativeInkArgs::class.java)
                val session = inkSession(args.session)
                input = File(activity.cacheDir, "ink-$session.json")
                if (result.resultCode != Activity.RESULT_OK) { invoke.resolve(JSObject()); return@execute }
                require(result.data?.getStringExtra("token") == session)
                val file = File(activity.filesDir, "native-ink/$session.json")
                val strokes = InkData.parse(file.readText())
                invoke.resolve(JSObject().apply { put("strokes", JSArray(strokes.toString())) })
            } catch (_: Exception) { invoke.reject("INK_INVALID") }
            finally { input?.delete() }
        }
    }
    private fun inkSession(value: String): String {
        require(value.length in 1..220)
        return java.security.MessageDigest.getInstance("SHA-256").digest(value.toByteArray()).joinToString("") { "%02x".format(it) }
    }
    @Command
    fun removeInk(invoke: Invoke) { io.execute { try {
        val session = inkSession(invoke.parseArgs(InkSessionArgs::class.java).session)
        val file = File(activity.filesDir, "native-ink/$session.json")
        android.util.AtomicFile(file).delete()
        check(!file.exists() && !File(file.path + ".bak").exists())
        File(activity.cacheDir, "ink-$session.json").let { if (it.exists()) check(it.delete()) }
        invoke.resolve()
    } catch (_: Exception) { invoke.reject("INK_REMOVE_FAILED") } } }
    @Command
    fun downloadInkModel(invoke: Invoke) { InkRecognition.download(invoke, invoke.parseArgs(InkLanguageArgs::class.java).language) }
    @Command
    fun recognizeInk(invoke: Invoke) { io.execute { val args = invoke.parseArgs(RecognizeInkArgs::class.java); InkRecognition.recognize(invoke, args.language, args.body) } }
    @Command
    fun screenPrivacy(invoke: Invoke) {
        activity.runOnUiThread { try {
            val enabled = invoke.parseArgs(PrivacyArgs::class.java).enabled
            if (enabled) activity.window.addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE) else activity.window.clearFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)
            check(activity.getSharedPreferences("privacy-v1", android.content.Context.MODE_PRIVATE).edit().putBoolean("secure", enabled).commit())
            invoke.resolve()
        } catch (_: Exception) { invoke.reject("PRIVACY_FAILED") } }
    }
    @Command
    fun privacyState(invoke: Invoke) { invoke.resolve(JSObject().apply { put("enabled", activity.getSharedPreferences("privacy-v1", android.content.Context.MODE_PRIVATE).getBoolean("secure", false)) }) }

    @Command
    fun pick(invoke: Invoke) {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "*/*"
            putExtra(Intent.EXTRA_MIME_TYPES, arrayOf("text/*", "application/octet-stream"))
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
        }
        try {
            startActivityForResult(invoke, intent, "picked")
        } catch (_: Exception) {
            invoke.reject("FILE_OPEN_FAILED")
        }
    }

    @ActivityCallback
    fun picked(invoke: Invoke, result: ActivityResult) {
        val data = result.data
        val uri = data?.data
        if (result.resultCode != Activity.RESULT_OK || data == null || uri == null) {
            invoke.resolve(JSObject())
            return
        }
        io.execute {
            try {
                val flags = data.flags and (Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
                if (flags != 0 && data.flags and Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION != 0) {
                    runCatching { resolver.takePersistableUriPermission(uri, flags) }
                }
                invoke.resolve(open(uri, flags and Intent.FLAG_GRANT_WRITE_URI_PERMISSION != 0, persisted(uri)))
            } catch (_: Exception) {
                invoke.reject("FILE_OPEN_FAILED")
            }
        }
    }

    @Command
    fun pickNotebook(invoke: Invoke) {
        try {
            startActivityForResult(invoke, Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).apply {
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
            }, "notebookPicked")
        } catch (_: Exception) {
            invoke.reject("FILE_OPEN_FAILED")
        }
    }

    @ActivityCallback
    fun notebookPicked(invoke: Invoke, result: ActivityResult) {
        val data = result.data
        val uri = data?.data
        if (result.resultCode != Activity.RESULT_OK || data == null || uri == null) {
            invoke.resolve(JSObject())
            return
        }
        io.execute {
            try {
                val flags = data.flags and (Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
                if (data.flags and Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION != 0) {
                    runCatching { resolver.takePersistableUriPermission(uri, flags) }
                }
                val notebookDurable = persisted(uri)
                val writable = data.flags and Intent.FLAG_GRANT_WRITE_URI_PERMISSION != 0
                val selected = NotebookOps(activity, uri, writable, notebookDurable) { before, after ->
                    sources.entries.filter { it.value == before }.forEach { it.setValue(after) }
                    val editor = savedSources.edit()
                    savedSources.all.entries.filter { it.value == before.toString() }.forEach { editor.putString(it.key, after.toString()) }
                    editor.commit()
                }
                val (selection, listing) = notebooks.select(selected) { it.scan(JSONObject()) }
                listing.put("selection", selection)
                invoke.resolve(listing)
            } catch (_: Exception) {
                invoke.reject("FILE_OPEN_FAILED")
            }
        }
    }

    @Command
    fun openNotebookFile(invoke: Invoke) {
        io.execute {
            try {
                val args = invoke.parseArgs(OpenNotebookFileArgs::class.java)
                val current = notebooks.resolve(args.selection)
                val file = current.entry(args.id)
                require(!file.directory)
                invoke.resolve(open(file.uri, current.writable, current.durable))
            } catch (_: Exception) {
                invoke.reject("FILE_OPEN_FAILED")
            }
        }
    }

    @Command
    fun scanNotebook(invoke: Invoke) { io.execute { try { val args = invoke.parseArgs(NotebookJsonArgs::class.java); invoke.resolve(notebooks.resolve(args.selection).scan(JSONObject(args.body))) } catch (_: Exception) { invoke.reject("FILE_OPEN_FAILED") } } }
    @Command
    fun cancelNotebookScan(invoke: Invoke) { runCatching { notebooks.resolve(invoke.parseArgs(NotebookSelectionArgs::class.java).selection).cancelled = true }; invoke.resolve() }
    @Command
    fun mutateNotebook(invoke: Invoke) { io.execute { try { val args = invoke.parseArgs(NotebookJsonArgs::class.java); invoke.resolve(notebooks.resolve(args.selection).mutate(JSONObject(args.body))) } catch (_: Exception) { invoke.reject("FILE_SAVE_FAILED") } } }
    @Command
    fun notebookInfo(invoke: Invoke) { io.execute { try { val args = invoke.parseArgs(OpenNotebookFileArgs::class.java); invoke.resolve(notebooks.resolve(args.selection).info(args.id)) } catch (_: Exception) { invoke.reject("FILE_OPEN_FAILED") } } }
    @Command
    fun readNotebookFile(invoke: Invoke) { io.execute { try { val args = invoke.parseArgs(OpenNotebookFileArgs::class.java); val file = notebooks.resolve(args.selection).entry(args.id); require(!file.directory); invoke.resolve(payload(file.name, read(file.uri))) } catch (_: Exception) { invoke.reject("FILE_OPEN_FAILED") } } }

    @Command
    fun next(invoke: Invoke) {
        val intent = (activity as? MainActivity)?.takeIncomingDocument()
        if (intent == null) {
            invoke.resolve(JSObject())
            return
        }
        io.execute {
            try {
                if (intent.action == MainActivity.QUICK_NOTE) {
                    invoke.resolve(JSObject().apply { put("newNote", true) })
                    return@execute
                }
                val uri = intent.data ?: intent.clipData?.getItemAt(0)?.uri ?: sharedUri(intent)
                if (uri != null) {
                    require(intent.flags and Intent.FLAG_GRANT_READ_URI_PERMISSION != 0)
                    val flags = intent.flags and (Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
                    if (intent.flags and Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION != 0) runCatching { resolver.takePersistableUriPermission(uri, flags) }
                    invoke.resolve(open(uri, flags and Intent.FLAG_GRANT_WRITE_URI_PERMISSION != 0, persisted(uri)))
                } else {
                    val text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()
                    invoke.resolve(if (text == null) JSObject() else payload("Shared note.md", text.toByteArray(Charsets.UTF_8)))
                }
            } catch (_: Exception) {
                invoke.reject("FILE_OPEN_FAILED")
            }
        }
    }

    @Suppress("DEPRECATION")
    private fun sharedUri(intent: Intent): Uri? = intent.getParcelableExtra(Intent.EXTRA_STREAM)

    @Command
    fun save(invoke: Invoke) {
        io.execute {
            try {
                val args = invoke.parseArgs(SaveDocumentArgs::class.java)
                val uri = resolveSource(args.id)
                require(canWrite(uri))
                val previous = read(uri)
                val expected = decode(args.base)
                val next = decode(args.body)
                if (!previous.contentEquals(expected)) {
                    invoke.resolve(status("conflict"))
                    return@execute
                }
                if (!previous.contentEquals(next)) {
                    // Keep only the previous version of this target so a provider failure is recoverable.
                    val recovery = File(activity.filesDir, "save-recovery")
                    check(recovery.isDirectory || recovery.mkdirs())
                    val backup = File(recovery, args.id)
                    val created = !backup.exists()
                    if (created) {
                        java.io.FileOutputStream(backup).use { output -> output.write(previous); output.fd.sync() }
                        val metadata = File(recovery, args.id + ".json")
                        val temporary = File(recovery, args.id + ".json.tmp")
                        val record = JSONObject().put("name", displayName(uri)).put("timestamp", System.currentTimeMillis())
                        java.io.FileOutputStream(temporary).use { output -> output.write(record.toString().toByteArray(Charsets.UTF_8)); output.fd.sync() }
                        check(temporary.renameTo(metadata))
                    }
                    check(resolver.openOutputStream(uri, "rwt")?.use { it.write(next); true } == true)
                    check(read(uri).contentEquals(next))
                    // A backup from an earlier failed operation remains recoverable,
                    // even if this later write succeeds with a different baseline.
                    if (created) { backup.delete(); File(recovery, args.id + ".json").delete() }
                }
                invoke.resolve(status("saved"))
            } catch (_: Exception) {
                invoke.reject("FILE_SAVE_FAILED")
            }
        }
    }

    @Command
    fun reopen(invoke: Invoke) {
        io.execute {
            try {
                val id = invoke.parseArgs(OpenNotebookFileArgs::class.java).id
                val uri = resolveSource(id)
                invoke.resolve(open(uri, canWrite(uri), savedSources.contains(id), id))
            } catch (_: Exception) { invoke.reject("FILE_OPEN_FAILED") }
        }
    }

    @Command
    fun recoveries(invoke: Invoke) {
        io.execute {
            try {
                val items = JSArray()
                File(activity.filesDir, "save-recovery").listFiles()?.filter { it.isFile && it.name.matches(Regex("[0-9a-f-]{36}")) }
                    ?.sortedByDescending { it.lastModified() }?.take(100)?.forEach { file ->
                        val record = runCatching { JSONObject(File(file.parentFile, file.name + ".json").readText()) }.getOrNull()
                        items.put(JSObject().apply {
                            put("id", file.name)
                            put("name", record?.optString("name", "Recovered note.md") ?: "Recovered note.md")
                            put("timestamp", record?.optLong("timestamp", file.lastModified()) ?: file.lastModified())
                        })
                    }
                invoke.resolve(JSObject().apply { put("files", items) })
            } catch (_: Exception) { invoke.reject("FILE_OPEN_FAILED") }
        }
    }

    @Command
    fun openRecovery(invoke: Invoke) {
        io.execute {
            try {
                val id = invoke.parseArgs(OpenNotebookFileArgs::class.java).id
                require(id.matches(Regex("[0-9a-f-]{36}")))
                val file = File(File(activity.filesDir, "save-recovery"), id)
                require(file.length() <= LIMIT)
                val record = runCatching { JSONObject(File(file.parentFile, id + ".json").readText()) }.getOrNull()
                invoke.resolve(payload(record?.optString("name", "Recovered note.md") ?: "Recovered note.md", file.readBytes()))
            } catch (_: Exception) { invoke.reject("FILE_OPEN_FAILED") }
        }
    }

    private fun displayName(uri: Uri): String = runCatching {
        resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
            if (cursor.moveToFirst()) cursor.getString(0) else null
        }
    }.getOrNull() ?: "Recovered note.md"

    private fun resolveSource(id: String): Uri = sources[id]
        ?: savedSources.getString(id, null)?.let { Uri.parse(it) } ?: error("Unknown document")

    private fun canWrite(uri: Uri): Boolean = activity.checkUriPermission(uri, Process.myPid(), Process.myUid(),
        Intent.FLAG_GRANT_WRITE_URI_PERMISSION) == PackageManager.PERMISSION_GRANTED

    private fun persisted(uri: Uri): Boolean = resolver.persistedUriPermissions.any { it.uri == uri && it.isReadPermission }

    private fun open(uri: Uri, writable: Boolean, durable: Boolean = false, existingId: String? = null): JSObject {
        require(uri.scheme == "content")
        val columns = arrayOf(OpenableColumns.DISPLAY_NAME, DocumentsContract.Document.COLUMN_FLAGS)
        var name = "Imported note.md"
        var supportsWrite = false
        runCatching {
            resolver.query(uri, columns, null, null, null)?.use { cursor ->
                if (cursor.moveToFirst()) {
                    val nameIndex = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    if (nameIndex >= 0) name = cursor.getString(nameIndex) ?: name
                    val flagsIndex = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_FLAGS)
                    supportsWrite = flagsIndex >= 0 && cursor.getInt(flagsIndex) and DocumentsContract.Document.FLAG_SUPPORTS_WRITE != 0
                }
            }
        }
        val result = payload(name, read(uri))
        val id = existingId ?: savedSources.all.entries.firstOrNull { it.value == uri.toString() }?.key ?: UUID.randomUUID().toString()
        sources[id] = uri
        if (sources.size > 64) sources.remove(sources.keys.first())
        val saved = durable && (savedSources.contains(id) || savedSources.edit().putString(id, uri.toString()).commit())
        result.put("id", id)
        result.put("durable", saved)
        result.put("writable", writable && supportsWrite && canWrite(uri))
        return result
    }

    private fun read(uri: Uri): ByteArray {
        val stream = runCatching { resolver.openInputStream(uri) }.getOrNull()
            ?: resolver.openFileDescriptor(uri, "r")?.let { android.os.ParcelFileDescriptor.AutoCloseInputStream(it) }
            ?: error("No input stream")
        return stream.use { input ->
            val buffer = ByteArray(16384)
            val output = ByteArrayOutputStream()
            while (true) {
                val count = input.read(buffer)
                if (count < 0) break
                require(count <= LIMIT - output.size())
                output.write(buffer, 0, count)
            }
            output.toByteArray()
        }
    }

    private fun decode(value: String): ByteArray {
        require(value.length <= ((LIMIT + 2) / 3) * 4)
        return Base64.decode(value, Base64.NO_WRAP).also { require(it.size <= LIMIT) }
    }

    private fun payload(name: String, bytes: ByteArray) = JSObject().apply {
        require(bytes.size <= LIMIT)
        put("body", Base64.encodeToString(bytes, Base64.NO_WRAP))
        put("name", name)
    }

    private fun status(value: String) = JSObject().apply { put("status", value) }

    private companion object {
        const val LIMIT = 2_000_004
        val supportedExtensions = setOf("md", "markdown", "mdown", "mkd", "txt")
    }
}
