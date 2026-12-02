package app.parsiword.mobile

import android.app.Activity
import android.content.Intent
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
import java.util.concurrent.Executors

@InvokeArg
class SaveDocumentArgs {
    lateinit var id: String
    lateinit var base: String
    lateinit var body: String
}

@InvokeArg
class OpenNotebookFileArgs { lateinit var id: String }

@TauriPlugin
class DocumentPlugin(private val activity: Activity) : Plugin(activity) {
    private val resolver = activity.contentResolver
    private val sources = LinkedHashMap<String, Uri>()
    private val notebookFiles = HashMap<String, Pair<Uri, Boolean>>()
    private val io = Executors.newSingleThreadExecutor()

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
                invoke.resolve(open(uri, flags and Intent.FLAG_GRANT_WRITE_URI_PERMISSION != 0))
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
                val root = DocumentsContract.getTreeDocumentId(uri)
                val writable = data.flags and Intent.FLAG_GRANT_WRITE_URI_PERMISSION != 0
                val name = resolver.query(DocumentsContract.buildDocumentUriUsingTree(uri, root),
                    arrayOf(DocumentsContract.Document.COLUMN_DISPLAY_NAME), null, null, null)?.use {
                    if (it.moveToFirst()) it.getString(0) else null
                } ?: "Notebook"
                val files = JSArray()
                notebookFiles.clear()
                var visited = 0
                fun scan(parent: String, path: String, depth: Int) {
                    if (depth > 8 || visited >= 2000) return
                    val children = DocumentsContract.buildChildDocumentsUriUsingTree(uri, parent)
                    val columns = arrayOf(DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                        DocumentsContract.Document.COLUMN_DISPLAY_NAME, DocumentsContract.Document.COLUMN_MIME_TYPE)
                    val directories = mutableListOf<Pair<String, String>>()
                    resolver.query(children, columns, null, null, null)?.use { cursor ->
                        while (visited < 2000 && cursor.moveToNext()) {
                            visited++
                            val child = cursor.getString(0) ?: continue
                            val label = cursor.getString(1) ?: continue
                            if (label.startsWith(".")) continue
                            val relative = path + label
                            if (cursor.getString(2) == DocumentsContract.Document.MIME_TYPE_DIR) {
                                directories.add(child to relative)
                            } else if (relative.substringAfterLast('.', "").lowercase() in supportedExtensions) {
                                val id = UUID.randomUUID().toString()
                                notebookFiles[id] = DocumentsContract.buildDocumentUriUsingTree(uri, child) to writable
                                files.put(JSObject().apply { put("id", id); put("path", relative) })
                            }
                        }
                    }
                    for ((child, relative) in directories) scan(child, "$relative/", depth + 1)
                }
                scan(root, "", 0)
                invoke.resolve(JSObject().apply { put("name", name); put("files", files) })
            } catch (_: Exception) {
                invoke.reject("FILE_OPEN_FAILED")
            }
        }
    }

    @Command
    fun openNotebookFile(invoke: Invoke) {
        io.execute {
            try {
                val (uri, writable) = notebookFiles[invoke.parseArgs(OpenNotebookFileArgs::class.java).id] ?: error("Unknown document")
                invoke.resolve(open(uri, writable))
            } catch (_: Exception) {
                invoke.reject("FILE_OPEN_FAILED")
            }
        }
    }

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
                    invoke.resolve(open(uri, false))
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
                val uri = sources[args.id] ?: error("Unknown document")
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
                    if (!backup.exists()) backup.writeBytes(previous)
                    check(resolver.openOutputStream(uri, "rwt")?.use { it.write(next); true } == true)
                    check(read(uri).contentEquals(next))
                    backup.delete()
                }
                invoke.resolve(status("saved"))
            } catch (_: Exception) {
                invoke.reject("FILE_SAVE_FAILED")
            }
        }
    }

    private fun open(uri: Uri, writable: Boolean): JSObject {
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
        if (writable && supportsWrite) {
            val id = UUID.randomUUID().toString()
            sources[id] = uri
            if (sources.size > 32) sources.remove(sources.keys.first())
            result.put("id", id)
        }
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
