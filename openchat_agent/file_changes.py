"""Persisted, size-bounded snapshots for agent workspace file changes."""

import difflib
import hashlib
import secrets
import time


MAX_RUN_SNAPSHOT_BYTES = 20 * 1024 * 1024
MAX_RENDERED_DIFF_LINES = 12000


def init_schema(connection):
    connection.executescript("""
    CREATE TABLE IF NOT EXISTS agent_file_changes(
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        chat_id TEXT NOT NULL,
        path TEXT NOT NULL,
        version INTEGER NOT NULL,
        before_content TEXT NOT NULL,
        after_content TEXT NOT NULL,
        before_sha256 TEXT NOT NULL,
        after_sha256 TEXT NOT NULL,
        added_lines INTEGER NOT NULL,
        removed_lines INTEGER NOT NULL,
        created_at REAL NOT NULL,
        UNIQUE(chat_id,path,version));
    CREATE INDEX IF NOT EXISTS idx_agent_file_changes_run
        ON agent_file_changes(run_id,created_at);
    """)


def _line_counts(before_content, after_content):
    before_lines = before_content.splitlines()
    after_lines = after_content.splitlines()
    added = 0
    removed = 0
    matcher = difflib.SequenceMatcher(None, before_lines, after_lines)
    for operation, before_start, before_end, after_start, after_end in matcher.get_opcodes():
        if operation in ("insert", "replace"):
            added += after_end - after_start
        if operation in ("delete", "replace"):
            removed += before_end - before_start
    return added, removed


def record_file_change(connection, run_id, chat_id, path, before_content,
                       after_content, created_at=None):
    if not isinstance(before_content, str) or not isinstance(after_content, str):
        raise ValueError("Datei-Snapshots müssen UTF-8-Text sein.")
    before_size = len(before_content.encode("utf-8"))
    after_size = len(after_content.encode("utf-8"))
    if before_size > 2 * 1024 * 1024 or after_size > 2 * 1024 * 1024:
        raise ValueError("Datei-Snapshots sind auf 2 MB begrenzt.")
    added, removed = _line_counts(before_content, after_content)
    before_sha256 = hashlib.sha256(before_content.encode("utf-8")).hexdigest()
    after_sha256 = hashlib.sha256(after_content.encode("utf-8")).hexdigest()
    row = {
        "path": path,
        "before_sha256": before_sha256,
        "after_sha256": after_sha256,
        "size": after_size,
        "added_lines": added,
        "removed_lines": removed,
        "changed": before_content != after_content,
        "diff_available": False,
    }
    if not row["changed"]:
        return row
    run_first = connection.execute(
        "SELECT before_content FROM agent_file_changes "
        "WHERE run_id=? AND path=? ORDER BY created_at,id LIMIT 1",
        (run_id, path),
    ).fetchone()
    run_before = run_first[0] if run_first else before_content
    run_added, run_removed = _line_counts(run_before, after_content)
    row["run_added_lines"] = run_added
    row["run_removed_lines"] = run_removed
    stored_bytes = connection.execute(
        "SELECT COALESCE(SUM("
        "length(CAST(before_content AS BLOB)) + "
        "length(CAST(after_content AS BLOB))),0) "
        "FROM agent_file_changes WHERE run_id=?",
        (run_id,),
    ).fetchone()[0]
    if stored_bytes + before_size + after_size > MAX_RUN_SNAPSHOT_BYTES:
        return row
    version = connection.execute(
        "SELECT COALESCE(MAX(version),0)+1 FROM agent_file_changes "
        "WHERE chat_id=? AND path=?",
        (str(chat_id), path),
    ).fetchone()[0]
    change_id = secrets.token_urlsafe(18)
    connection.execute(
        "INSERT INTO agent_file_changes("
        "id,run_id,chat_id,path,version,before_content,after_content,"
        "before_sha256,after_sha256,added_lines,removed_lines,created_at) "
        "VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
        (
            change_id, run_id, str(chat_id), path, version,
            before_content, after_content, before_sha256, after_sha256,
            added, removed, created_at or time.time(),
        ),
    )
    row["change_id"] = change_id
    row["version"] = version
    row["diff_available"] = True
    return row


def get_file_change(connection, change_id, run_id, user_id):
    return connection.execute(
        "SELECT changes.* FROM agent_file_changes AS changes "
        "JOIN agent_runs AS runs ON runs.id=changes.run_id "
        "WHERE changes.id=? AND changes.run_id=? AND runs.user_id=?",
        (change_id, run_id, user_id),
    ).fetchone()


def render_file_diff(before_content, after_content):
    before_lines = before_content.splitlines()
    after_lines = after_content.splitlines()
    matcher = difflib.SequenceMatcher(None, before_lines, after_lines)
    lines = []
    truncated = False

    def append_line(kind, old_line, new_line, text):
        nonlocal truncated
        if len(lines) >= MAX_RENDERED_DIFF_LINES:
            truncated = True
            return
        lines.append({
            "kind": kind,
            "old_line": old_line,
            "new_line": new_line,
            "text": text,
        })

    for group in matcher.get_grouped_opcodes(3):
        for operation, before_start, before_end, after_start, after_end in group:
            if operation == "equal":
                for offset, index in enumerate(range(before_start, before_end)):
                    append_line(
                        "context", index + 1, after_start + offset + 1,
                        before_lines[index],
                    )
            elif operation in ("delete", "replace"):
                for index in range(before_start, before_end):
                    append_line("removed", index + 1, None, before_lines[index])
            if operation in ("insert", "replace"):
                for index in range(after_start, after_end):
                    append_line("added", None, index + 1, after_lines[index])
            if truncated:
                break
        if truncated:
            break
    return {"lines": lines, "truncated": truncated}
