package app.parsiword.mobile
import org.junit.Assert.*
import org.junit.Test

class VerifiedCopyTest {
    @Test fun failedInstalledVerificationVacatesChangedUriBeforeRestoringOriginal() {
        val files = mutableMapOf("notes.md" to "Original", ".temporary" to "Copied", "source.md" to "Copied")
        val removed = mutableListOf<String>()
        val rename: (String, String) -> String = { from, name -> check(!files.containsKey(name)); files[name] = files.remove(from) ?: error("MISSING"); name }
        val digest: (String) -> String = { path -> if (path == "notes.md" && files[path] == "Copied") error("Read failed after install"); files[path] ?: error("MISSING") }
        assertThrows(IllegalStateException::class.java) {
            VerifiedCopy.install(".temporary", "notes.md", "notes.md", "notes.md", ".backup", digest, rename, { path -> removed.add(path); files.remove(path) != null })
        }
        assertEquals("Original", files["notes.md"])
        assertEquals("Copied", files["source.md"])
        assertTrue(removed.contains("notes.md"))
        assertFalse(files.containsKey(".backup"))
    }
}
