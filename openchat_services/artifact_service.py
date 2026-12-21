"""Persistent artifact storage and version management for OpenChat."""

import hashlib
import json
import mimetypes
import os
import secrets
import sqlite3
import time
import zipfile


ALLOWED_TYPES = {
    "website", "code_project", "document", "presentation",
    "spreadsheet", "data_analysis", "diagram",
}
MAX_FILES = 80
MAX_ARTIFACT_BYTES = 20 * 1024 * 1024
MAX_FILE_BYTES = MAX_ARTIFACT_BYTES


def _connect(db_path):
    conn = sqlite3.connect(db_path, timeout=30)
    conn.row_factory = sqlite3.Row
    return conn


def init_schema(db_path):
    conn = _connect(db_path)
    try:
        conn.executescript("""
        CREATE TABLE IF NOT EXISTS artifacts(
            id TEXT PRIMARY KEY,
            user_id INTEGER NOT NULL,
            chat_id TEXT NOT NULL DEFAULT '',
            title TEXT NOT NULL,
            type TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'ready',
            current_version INTEGER NOT NULL DEFAULT 1,
            metadata TEXT NOT NULL DEFAULT '{}',
            created_at REAL NOT NULL,
            updated_at REAL NOT NULL);
        CREATE TABLE IF NOT EXISTS artifact_versions(
            id TEXT PRIMARY KEY,
            artifact_id TEXT NOT NULL,
            version INTEGER NOT NULL,
            summary TEXT NOT NULL DEFAULT '',
            metadata TEXT NOT NULL DEFAULT '{}',
            created_at REAL NOT NULL,
            UNIQUE(artifact_id,version));
        CREATE TABLE IF NOT EXISTS artifact_files(
            id TEXT PRIMARY KEY,
            artifact_id TEXT NOT NULL,
            version INTEGER NOT NULL,
            path TEXT NOT NULL,
            stored_name TEXT NOT NULL,
            mime TEXT NOT NULL,
            size INTEGER NOT NULL,
            sha256 TEXT NOT NULL,
            created_at REAL NOT NULL,
            UNIQUE(artifact_id,version,path));
        CREATE INDEX IF NOT EXISTS idx_artifacts_owner_updated
            ON artifacts(user_id,updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_artifact_versions_artifact
            ON artifact_versions(artifact_id,version DESC);
        CREATE INDEX IF NOT EXISTS idx_artifact_files_version
            ON artifact_files(artifact_id,version);
        """)
        conn.commit()
    finally:
        conn.close()


def _safe_relative_path(value):
    if not isinstance(value, str):
        return None
    value = value.replace("\\", "/").strip()
    if not value or value.startswith("/") or "\x00" in value:
        return None
    parts = value.split("/")
    if any(part in ("", ".", "..") for part in parts):
        return None
    if len("/".join(parts).encode("utf-8")) > 512:
        return None
    return "/".join(parts)


def _normalize_files(files):
    if not isinstance(files, list) or not 1 <= len(files) <= MAX_FILES:
        raise ValueError("Artefakte benötigen zwischen 1 und 80 Dateien.")
    normalized = []
    total = 0
    seen = set()
    for item in files:
        if not isinstance(item, dict):
            raise ValueError("Ungültige Artefaktdatei.")
        path = _safe_relative_path(item.get("path"))
        content = item.get("content")
        content_bytes = item.get("content_bytes")
        text_content = isinstance(content, str) and content_bytes is None
        binary_content = content is None and isinstance(content_bytes, bytes)
        if not path or not (text_content or binary_content):
            raise ValueError("Pfad oder Inhalt der Artefaktdatei ist ungültig.")
        if path in seen:
            raise ValueError("Eine Artefaktdatei wurde doppelt angegeben.")
        seen.add(path)
        raw = content.encode("utf-8") if isinstance(content, str) else content_bytes
        if len(raw) > MAX_FILE_BYTES:
            raise ValueError("Eine Artefaktdatei ist größer als 20 MB.")
        total += len(raw)
        if total > MAX_ARTIFACT_BYTES:
            raise ValueError("Das Artefakt ist größer als 20 MB.")
        mime, _ = mimetypes.guess_type(path)
        normalized.append({
            "path": path,
            "content": raw,
            "mime": mime or "application/octet-stream",
        })
    return normalized


def _artifact_row(db_path, user_id, artifact_id):
    conn = _connect(db_path)
    try:
        row = conn.execute(
            "SELECT * FROM artifacts WHERE id=? AND user_id=?", (artifact_id, user_id)
        ).fetchone()
        return dict(row) if row else None
    finally:
        conn.close()


def _file_root(storage_dir, artifact_id, version):
    return os.path.realpath(os.path.join(storage_dir, artifact_id, str(version)))


def _write_files(storage_dir, artifact_id, version, files):
    root = _file_root(storage_dir, artifact_id, version)
    os.makedirs(root, exist_ok=True)
    records = []
    for item in files:
        full_path = os.path.realpath(os.path.join(root, *item["path"].split("/")))
        try:
            inside = os.path.commonpath((root, full_path)) == root
        except ValueError:
            inside = False
        if not inside:
            raise ValueError("Unsicherer Artefaktpfad.")
        os.makedirs(os.path.dirname(full_path), exist_ok=True)
        with open(full_path, "wb") as output:
            output.write(item["content"])
        digest = hashlib.sha256(item["content"]).hexdigest()
        records.append({
            "path": item["path"],
            "mime": item["mime"],
            "size": len(item["content"]),
            "sha256": digest,
        })
    return records


def list_artifacts(db_path, user_id, artifact_type=None, query=None):
    conn = _connect(db_path)
    try:
        sql = "SELECT * FROM artifacts WHERE user_id=?"
        params = [user_id]
        if artifact_type:
            sql += " AND type=?"
            params.append(artifact_type)
        if query:
            sql += " AND lower(title) LIKE ?"
            params.append("%" + str(query).lower()[:100] + "%")
        sql += " ORDER BY updated_at DESC LIMIT 200"
        rows = conn.execute(sql, params).fetchall()
        items = []
        for row in rows:
            item = dict(row)
            item["metadata"] = json.loads(item["metadata"])
            items.append(item)
        return items
    finally:
        conn.close()


def create_artifact(db_path, storage_dir, user_id, chat_id, title, artifact_type,
                    files, metadata=None, summary=""):
    if artifact_type not in ALLOWED_TYPES:
        raise ValueError("Nicht unterstützter Artefakttyp.")
    title = str(title or "").strip()[:160]
    if not title:
        raise ValueError("Der Artefakttitel ist erforderlich.")
    normalized = _normalize_files(files)
    metadata = metadata if isinstance(metadata, dict) else {}
    artifact_id = secrets.token_urlsafe(18)
    version_id = secrets.token_urlsafe(18)
    now = time.time()
    records = _write_files(storage_dir, artifact_id, 1, normalized)
    conn = _connect(db_path)
    try:
        with conn:
            conn.execute(
                "INSERT INTO artifacts(id,user_id,chat_id,title,type,status,current_version,"
                "metadata,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
                (artifact_id, user_id, str(chat_id or ""), title, artifact_type, "ready", 1,
                 json.dumps(metadata, ensure_ascii=False), now, now),
            )
            conn.execute(
                "INSERT INTO artifact_versions(id,artifact_id,version,summary,metadata,created_at)"
                " VALUES(?,?,?,?,?,?)",
                (version_id, artifact_id, 1, str(summary or "")[:500],
                 json.dumps(metadata, ensure_ascii=False), now),
            )
            for record in records:
                conn.execute(
                    "INSERT INTO artifact_files(id,artifact_id,version,path,stored_name,mime,size,sha256,created_at)"
                    " VALUES(?,?,?,?,?,?,?,?,?)",
                    (secrets.token_urlsafe(18), artifact_id, 1, record["path"],
                     record["path"], record["mime"], record["size"], record["sha256"], now),
                )
    finally:
        conn.close()
    artifact = _artifact_row(db_path, user_id, artifact_id)
    artifact["files"] = get_files(db_path, user_id, artifact_id, 1)
    return artifact


def get_files(db_path, user_id, artifact_id, version=None):
    artifact = _artifact_row(db_path, user_id, artifact_id)
    if not artifact:
        return None
    if version is None:
        version = artifact["current_version"]
    conn = _connect(db_path)
    try:
        rows = conn.execute(
            "SELECT path,mime,size,sha256,created_at FROM artifact_files "
            "WHERE artifact_id=? AND version=? ORDER BY path",
            (artifact_id, int(version)),
        ).fetchall()
        return [dict(row) for row in rows]
    finally:
        conn.close()


def get_artifact(db_path, user_id, artifact_id, version=None):
    artifact = _artifact_row(db_path, user_id, artifact_id)
    if not artifact:
        return None
    artifact["metadata"] = json.loads(artifact["metadata"])
    artifact["files"] = get_files(db_path, user_id, artifact_id,
                                  artifact["current_version"] if version is None else version)
    artifact["versions"] = list_versions(db_path, user_id, artifact_id)
    return artifact


def list_versions(db_path, user_id, artifact_id):
    artifact = _artifact_row(db_path, user_id, artifact_id)
    if not artifact:
        return None
    conn = _connect(db_path)
    try:
        rows = conn.execute(
            "SELECT id,version,summary,metadata,created_at FROM artifact_versions "
            "WHERE artifact_id=? ORDER BY version DESC",
            (artifact_id,),
        ).fetchall()
        result = []
        for row in rows:
            item = dict(row)
            item["metadata"] = json.loads(item["metadata"])
            result.append(item)
        return result
    finally:
        conn.close()


def update_artifact(db_path, storage_dir, user_id, artifact_id, files,
                    title=None, metadata=None, summary=""):
    artifact = _artifact_row(db_path, user_id, artifact_id)
    if not artifact:
        return None
    normalized = _normalize_files(files)
    next_version = int(artifact["current_version"]) + 1
    new_metadata = metadata if isinstance(metadata, dict) else json.loads(artifact["metadata"])
    new_title = str(title).strip()[:160] if isinstance(title, str) and str(title).strip() else artifact["title"]
    now = time.time()
    records = _write_files(storage_dir, artifact_id, next_version, normalized)
    conn = _connect(db_path)
    try:
        with conn:
            conn.execute(
                "UPDATE artifacts SET title=?,metadata=?,current_version=?,status='ready',updated_at=? "
                "WHERE id=? AND user_id=?",
                (new_title, json.dumps(new_metadata, ensure_ascii=False), next_version, now,
                 artifact_id, user_id),
            )
            conn.execute(
                "INSERT INTO artifact_versions(id,artifact_id,version,summary,metadata,created_at)"
                " VALUES(?,?,?,?,?,?)",
                (secrets.token_urlsafe(18), artifact_id, next_version, str(summary or "")[:500],
                 json.dumps(new_metadata, ensure_ascii=False), now),
            )
            for record in records:
                conn.execute(
                    "INSERT INTO artifact_files(id,artifact_id,version,path,stored_name,mime,size,sha256,created_at)"
                    " VALUES(?,?,?,?,?,?,?,?,?)",
                    (secrets.token_urlsafe(18), artifact_id, next_version, record["path"],
                     record["path"], record["mime"], record["size"], record["sha256"], now),
                )
    finally:
        conn.close()
    return get_artifact(db_path, user_id, artifact_id)


def restore_artifact(db_path, storage_dir, user_id, artifact_id, version):
    artifact = _artifact_row(db_path, user_id, artifact_id)
    if not artifact:
        return None
    conn = _connect(db_path)
    try:
        source = conn.execute(
            "SELECT version,summary,metadata FROM artifact_versions "
            "WHERE artifact_id=? AND version=?",
            (artifact_id, int(version)),
        ).fetchone()
        if not source:
            return False
    finally:
        conn.close()

    source_root = _file_root(storage_dir, artifact_id, int(source["version"]))
    rows = get_files(db_path, user_id, artifact_id, int(source["version"]))
    if rows is None:
        return False
    files = []
    for row in rows:
        full_path = os.path.realpath(os.path.join(source_root, *row["path"].split("/")))
        try:
            if os.path.commonpath((source_root, full_path)) != source_root:
                continue
            with open(full_path, "rb") as source_file:
                content = source_file.read()
        except OSError:
            continue
        files.append({
            "path": row["path"],
            "content": content.decode("utf-8"),
        })
    if not files:
        return False
    next_version = int(artifact["current_version"]) + 1
    normalized = _normalize_files(files)
    records = _write_files(storage_dir, artifact_id, next_version, normalized)
    metadata = json.loads(source["metadata"])
    now = time.time()
    conn = _connect(db_path)
    try:
        with conn:
            conn.execute(
                "UPDATE artifacts SET metadata=?,current_version=?,status='ready',updated_at=? "
                "WHERE id=? AND user_id=?",
                (json.dumps(metadata, ensure_ascii=False), next_version, now, artifact_id, user_id),
            )
            conn.execute(
                "INSERT INTO artifact_versions(id,artifact_id,version,summary,metadata,created_at)"
                " VALUES(?,?,?,?,?,?)",
                (secrets.token_urlsafe(18), artifact_id, next_version,
                 "Wiederhergestellt aus Version %d" % int(source["version"]),
                 json.dumps(metadata, ensure_ascii=False), now),
            )
            for record in records:
                conn.execute(
                    "INSERT INTO artifact_files(id,artifact_id,version,path,stored_name,mime,size,sha256,created_at)"
                    " VALUES(?,?,?,?,?,?,?,?,?)",
                    (secrets.token_urlsafe(18), artifact_id, next_version, record["path"],
                     record["path"], record["mime"], record["size"], record["sha256"], now),
                )
    finally:
        conn.close()
    return get_artifact(db_path, user_id, artifact_id)


def get_file(db_path, storage_dir, user_id, artifact_id, version, relative_path):
    artifact = _artifact_row(db_path, user_id, artifact_id)
    if not artifact:
        return None
    safe_path = _safe_relative_path(relative_path)
    if not safe_path:
        return None
    root = _file_root(storage_dir, artifact_id, int(version))
    full_path = os.path.realpath(os.path.join(root, *safe_path.split("/")))
    try:
        if os.path.commonpath((root, full_path)) != root:
            return None
    except ValueError:
        return None
    conn = _connect(db_path)
    try:
        row = conn.execute(
            "SELECT mime FROM artifact_files "
            "WHERE artifact_id=? AND version=? AND path=?",
            (artifact_id, int(version), safe_path),
        ).fetchone()
    finally:
        conn.close()
    if not row or not os.path.isfile(full_path):
        return None
    try:
        if os.path.getsize(full_path) > MAX_FILE_BYTES:
            return None
        with open(full_path, "rb") as source_file:
            return source_file.read(), row["mime"]
    except OSError:
        return None


def create_archive(db_path, storage_dir, user_id, artifact_id, version=None):
    artifact = _artifact_row(db_path, user_id, artifact_id)
    if not artifact:
        return None
    selected = artifact["current_version"] if version is None else int(version)
    rows = get_files(db_path, user_id, artifact_id, selected)
    if rows is None:
        return None
    root = _file_root(storage_dir, artifact_id, selected)
    import io
    archive = io.BytesIO()
    with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as zipped:
        for row in rows:
            full_path = os.path.realpath(os.path.join(root, *row["path"].split("/")))
            try:
                if os.path.commonpath((root, full_path)) == root and os.path.isfile(full_path):
                    zipped.write(full_path, row["path"])
            except (OSError, ValueError):
                continue
    archive.seek(0)
    return archive.read()


def duplicate_artifact(db_path, storage_dir, user_id, artifact_id):
    artifact = _artifact_row(db_path, user_id, artifact_id)
    if not artifact:
        return None
    files = get_files(db_path, user_id, artifact_id, artifact["current_version"])
    if files is None:
        return None
    root = _file_root(storage_dir, artifact_id, artifact["current_version"])
    copied = []
    for row in files:
        full_path = os.path.realpath(os.path.join(root, *row["path"].split("/")))
        try:
            if os.path.commonpath((root, full_path)) != root:
                continue
            with open(full_path, "rb") as source_file:
                content = source_file.read().decode("utf-8")
        except (OSError, UnicodeError):
            continue
        copied.append({"path": row["path"], "content": content})
    if not copied:
        return None
    return create_artifact(
        db_path, storage_dir, user_id, artifact["chat_id"],
        str(artifact["title"]) + " (Kopie)", artifact["type"], copied,
        json.loads(artifact["metadata"]), "Dupliziert",
    )


def delete_artifact(db_path, storage_dir, user_id, artifact_id):
    artifact = _artifact_row(db_path, user_id, artifact_id)
    if not artifact:
        return False
    conn = _connect(db_path)
    try:
        with conn:
            conn.execute("DELETE FROM artifact_files WHERE artifact_id=?", (artifact_id,))
            conn.execute("DELETE FROM artifact_versions WHERE artifact_id=?", (artifact_id,))
            conn.execute("DELETE FROM artifacts WHERE id=? AND user_id=?", (artifact_id, user_id))
    finally:
        conn.close()
    root = os.path.realpath(os.path.join(storage_dir, artifact_id))
    try:
        if os.path.commonpath((os.path.realpath(storage_dir), root)) == os.path.realpath(storage_dir):
            for current, dirs, names in os.walk(root, topdown=False):
                for name in names:
                    os.unlink(os.path.join(current, name))
                for name in dirs:
                    os.rmdir(os.path.join(current, name))
            if os.path.isdir(root):
                os.rmdir(root)
    except (OSError, ValueError):
        pass
    return True
