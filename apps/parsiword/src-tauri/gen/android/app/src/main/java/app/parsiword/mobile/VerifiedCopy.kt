package app.parsiword.mobile

/** Provider renames may change IDs. Always vacate the installed ID before rollback. */
internal object VerifiedCopy {
    fun <T : Any, D> install(temporary: T, target: T?, originalName: String, name: String, backupName: String,
        digest: (T) -> D, rename: (T, String) -> T, delete: (T) -> Boolean, restored: (T) -> Unit = {}): T {
        val copied = digest(temporary)
        val previous = target?.let(digest)
        var backup: T? = null
        var installed: T? = null
        try {
            if (target != null) backup = rename(target, backupName)
            installed = rename(temporary, name)
            check(digest(installed) == copied) { "VERIFY_FAILED" }
        } catch (failure: Exception) {
            if (backup != null) {
                try {
                    if (installed != null) check(delete(installed))
                    val original = rename(backup, originalName)
                    check(digest(original) == previous)
                    restored(original)
                } catch (_: Exception) { throw IllegalStateException("REPLACE_RECOVERY_REQUIRED", failure) }
            } else if (installed != null) runCatching { delete(installed) }
            runCatching { delete(temporary) }
            throw failure
        }
        backup?.let { runCatching { delete(it) } }
        return installed!!
    }
}
