package app.parsiword.mobile
import java.util.UUID

/** A failed pick cannot change selection; a stale UI can never target a newer tree. */
internal class NotebookSessions<T> {
    @Volatile private var current: Pair<String, T>? = null
    fun <R> select(value: T, scan: (T) -> R): Pair<String, R> {
        val result = scan(value)
        val id = UUID.randomUUID().toString()
        current = id to value
        return id to result
    }
    fun resolve(id: String): T {
        val selected = current
        check(selected != null && id == selected.first) { "NOTEBOOK_STALE" }
        return selected.second
    }
}
