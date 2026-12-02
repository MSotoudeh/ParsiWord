package app.parsiword.mobile

import android.app.Activity
import android.net.Uri
import android.provider.DocumentsContract as DC
import android.provider.DocumentsContract.Document as Doc
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import org.json.JSONObject
import java.security.MessageDigest
import java.util.UUID

class NotebookOps(private val activity: Activity, val tree: Uri, val writable: Boolean, val durable: Boolean,
    private val relocated: (Uri, Uri) -> Unit) {
    private val resolver = activity.contentResolver
    private val rootId = DC.getTreeDocumentId(tree)
    private val root = DC.buildDocumentUriUsingTree(tree, rootId)
    @Volatile var cancelled = false
    data class Entry(val uri: Uri, val name: String, val directory: Boolean, val size: Long, val parent: Uri)
    private val entries = HashMap<String, Entry>()
    private fun children(parent: Uri): List<Entry> {
        val result = mutableListOf<Entry>()
        val uri = DC.buildChildDocumentsUriUsingTree(tree, DC.getDocumentId(parent))
        resolver.query(uri, arrayOf(Doc.COLUMN_DOCUMENT_ID, Doc.COLUMN_DISPLAY_NAME, Doc.COLUMN_MIME_TYPE, Doc.COLUMN_SIZE), null, null, null)?.use { cursor ->
            while (cursor.moveToNext()) {
                val id = cursor.getString(0) ?: continue
                result.add(Entry(DC.buildDocumentUriUsingTree(tree, id), cursor.getString(1) ?: continue, cursor.getString(2) == Doc.MIME_TYPE_DIR, if (cursor.isNull(3)) 0 else cursor.getLong(3), parent))
            }
        }
        return result
    }
    fun entry(id: String): Entry = entries[id] ?: error("MISSING")
    fun scan(options: JSONObject): JSObject {
        cancelled = false
        entries.clear()
        val depth = options.optInt("depth", 8).coerceIn(0, 20)
        val maximum = options.optInt("maximum", 2000).coerceIn(10, 10000)
        val hidden = options.optBoolean("hidden", false)
        val excluded = options.optJSONArray("excluded")
        val exclusions = (0 until (excluded?.length() ?: 0)).map { excluded!!.optString(it) }.filter { it.isNotBlank() }.take(100)
        val files = JSArray()
        var visited = 0
        var limited = false
        fun visit(parent: Uri, path: String, level: Int) {
            for (file in children(parent)) {
                check(!cancelled)
                if (++visited > maximum) { limited = true; return }
                if (!hidden && file.name.startsWith(".")) continue
                val relative = path + file.name
                if (exclusions.any { relative == it || relative.startsWith("$it/") }) continue
                entries[relative] = file
                if (file.directory || file.name.substringAfterLast('.', "").lowercase() in extensions || !file.name.contains('.')) {
                    files.put(JSObject().apply { put("id", relative); put("path", relative); put("kind", if (file.directory) "directory" else "file"); put("size", file.size) })
                }
                if (file.directory) { if (level < depth) visit(file.uri, "$relative/", level + 1) else limited = true }
                if (visited >= maximum) { limited = true; return }
            }
        }
        visit(root, "", 0)
        val name = resolver.query(root, arrayOf(Doc.COLUMN_DISPLAY_NAME), null, null, null)?.use { if (it.moveToFirst()) it.getString(0) else null } ?: "Notebook"
        return JSObject().apply { put("name", name); put("files", files); put("limited", limited); put("writable", writable) }
    }
    private fun path(value: String): List<String> {
        val parts = value.trim().replace('\\', '/').split('/')
        require(value.length <= 1024 && parts.none { it.isBlank() || it == "." || it == ".." || ':' in it || it.any { char -> char.code < 32 } })
        return parts
    }
    private fun parent(value: String): Pair<Uri, String> {
        val parts = path(value)
        var uri = root
        for (part in parts.dropLast(1)) uri = children(uri).first { it.name == part && it.directory }.uri
        return uri to parts.last()
    }
    fun digest(uri: Uri): Pair<Long, String> {
        val hash = MessageDigest.getInstance("SHA-256")
        var total = 0L
        resolver.openInputStream(uri)!!.use { input ->
            val buffer = ByteArray(16384)
            while (true) { val count = input.read(buffer); if (count < 0) break; total += count; require(total <= 64 * 1024 * 1024); hash.update(buffer, 0, count) }
        }
        return total to hash.digest().joinToString("") { "%02x".format(it) }
    }
    fun info(id: String): JSObject {
        val (size, sha) = digest(entry(id).uri)
        return JSObject().apply { put("size", size); put("sha256", sha) }
    }
    private fun copyFile(source: Entry, destination: Uri, name: String, replace: Boolean, budget: LongArray? = null): Uri {
        require(!source.directory)
        val target = children(destination).firstOrNull { it.name.equals(name, ignoreCase = true) }
        if (target != null && (!replace || target.directory)) error("EXISTS")
        require(target?.uri != source.uri)
        val temporary = DC.createDocument(resolver, destination, "application/octet-stream", ".parsiword-${UUID.randomUUID()}") ?: error("CREATE_FAILED")
        try {
            resolver.openInputStream(source.uri)!!.use { input -> resolver.openOutputStream(temporary, "wt")!!.use { output ->
                val buffer = ByteArray(16384); var size = 0L
                while (true) { val count = input.read(buffer); if (count < 0) break; size += count; require(size <= 64 * 1024 * 1024); if (budget != null) { budget[1] += count; require(budget[1] <= 256 * 1024 * 1024) }; output.write(buffer, 0, count) }
            } }
            val copied = digest(temporary)
            check(copied == digest(source.uri))
            val result = VerifiedCopy.install(temporary, target?.uri, target?.name ?: name, name, ".parsiword-backup-${UUID.randomUUID()}",
                ::digest, { uri, next -> DC.renameDocument(resolver, uri, next) ?: error("RENAME_FAILED") },
                { uri -> DC.deleteDocument(resolver, uri) }, { uri -> target?.let { relocated(it.uri, uri) } })
            if (target != null) relocated(target.uri, result)
            return result
        } catch (error: Exception) {
            runCatching { DC.deleteDocument(resolver, temporary) }
            throw error
        }
    }
    private fun copyTree(source: Entry, destination: Uri, name: String, depth: Int = 0, budget: LongArray = longArrayOf(0, 0)): Uri {
        require(depth <= 20 && ++budget[0] <= 10000)
        if (!source.directory) {
            return copyFile(source, destination, name, false, budget)
        }
        if (children(destination).any { it.name.equals(name, ignoreCase = true) }) error("EXISTS")
        val folder = DC.createDocument(resolver, destination, Doc.MIME_TYPE_DIR, name) ?: error("CREATE_FAILED")
        try { for (child in children(source.uri)) copyTree(child, folder, child.name, depth + 1, budget) }
        catch (error: Exception) { runCatching { DC.deleteDocument(resolver, folder) }; throw error }
        return folder
    }

    fun mutate(command: JSONObject): JSObject {
        check(writable)
        val action = command.getString("action")
        val target = command.optString("target")
        val ids = command.optJSONArray("ids")
        val selected = if (action in listOf("file", "directory")) listOf("") else (0 until (ids?.length() ?: 0)).map { ids!!.getString(it) }.take(200)
        val results = JSArray()
        for (id in selected) {
            var destinationPath = target
            try {
                if (action in listOf("file", "directory")) {
                    val (destination, name) = parent(target)
                    if (children(destination).any { it.name.equals(name, ignoreCase = true) }) error("EXISTS")
                    val uri = DC.createDocument(resolver, destination, if (action == "directory") Doc.MIME_TYPE_DIR else "text/markdown", name) ?: error("CREATE_FAILED")
                    if (action == "file") resolver.openOutputStream(uri, "wt")!!.use { it.write(command.optString("text").toByteArray(Charsets.UTF_8)) }
                } else {
                    val source = entry(id)
                    if (action == "delete") { require(!source.directory || command.optBoolean("recursive")); check(DC.deleteDocument(resolver, source.uri)); destinationPath = id }
                    else {
                        destinationPath = target + if (selected.size > 1) "/${source.name}" else ""
                        require(destinationPath != id && !destinationPath.startsWith("$id/"))
                        val (destination, name) = parent(destinationPath)
                        when (action) {
                            "rename" -> {
                                val originalParent = source.parent
                                require(DC.getDocumentId(originalParent) == DC.getDocumentId(destination))
                                if (children(destination).any { it.name.equals(name, ignoreCase = true) }) error("EXISTS")
                                val renamed = DC.renameDocument(resolver, source.uri, name) ?: error("RENAME_FAILED")
                                relocated(source.uri, renamed)
                            }
                            "copy", "move" -> {
                                if (source.directory && action == "move") {
                                    if (children(destination).any { it.name.equals(name, ignoreCase = true) }) error("EXISTS")
                                    if (name != source.name) error("MOVE_RENAME_UNSUPPORTED")
                                    val moved = DC.moveDocument(resolver, source.uri, source.parent, destination) ?: error("MOVE_UNSUPPORTED")
                                    relocated(source.uri, moved)
                                } else {
                                    val copy = if (source.directory) copyTree(source, destination, name) else copyFile(source, destination, name, command.optBoolean("replace"))
                                    if (action == "move") { check(digest(source.uri) == digest(copy)); check(DC.deleteDocument(resolver, source.uri)); relocated(source.uri, copy) }
                                }
                            }
                            else -> error("UNSUPPORTED")
                        }
                    }
                }
                results.put(JSObject().apply { put("id", id); put("path", destinationPath); put("status", "ok") })
            } catch (error: Exception) { results.put(JSObject().apply { put("id", id); put("path", destinationPath); put("status", if (error.message == "EXISTS") "exists" else "error"); put("error", error.message ?: "FAILED") }) }
        }
        return JSObject().apply { put("results", results) }
    }
    companion object {
        val extensions = setOf("md", "markdown", "mdown", "mkd", "mkdn", "mdwn", "mdtxt", "mdtext", "workbook", "txt", "log", "csv", "org", "adoc", "json", "yaml", "yml", "toml", "ini", "ics", "vcf", "py", "js", "ts", "kt", "java", "rs", "go", "sh", "tex")
    }
}
