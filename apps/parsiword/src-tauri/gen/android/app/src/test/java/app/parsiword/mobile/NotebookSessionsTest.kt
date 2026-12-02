package app.parsiword.mobile
import org.junit.Assert.*
import org.junit.Test

class NotebookSessionsTest {
    @Test fun failedScanKeepsPreviousSelectionAndLateSuccessRejectsOldMutations() {
        val sessions = NotebookSessions<String>()
        val (first, _) = sessions.select("Folder A") { "scanned" }
        assertThrows(IllegalStateException::class.java) { sessions.select("Folder B") { error("scan failed") } }
        assertEquals("Folder A", sessions.resolve(first))
        val (second, _) = sessions.select("Folder B") { "late successful scan" }
        var touched = false
        assertThrows(IllegalStateException::class.java) { sessions.resolve(first).also { touched = true } }
        assertFalse(touched)
        assertEquals("Folder B", sessions.resolve(second))
    }
}
