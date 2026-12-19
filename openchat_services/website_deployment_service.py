"""Versioned, static-only website deployments for Agent Library projects."""

import hashlib
import html
from html.parser import HTMLParser
import ipaddress
import json
import mimetypes
import os
import re
import secrets
import sqlite3
import time
import urllib.parse

from . import agent_library_service, artifact_service


_HTML_EXTENSIONS = {".html", ".htm"}
_STATIC_EXTENSIONS = {
    ".css", ".gif", ".ico", ".jpeg", ".jpg", ".js", ".json", ".mjs",
    ".mp3", ".mp4", ".ogg", ".otf", ".pdf", ".png", ".svg", ".txt",
    ".ttf", ".wasm", ".webm", ".webmanifest", ".webp", ".woff", ".woff2",
    ".xml",
}
_BLOCKED_NAMES = {
    ".git", ".hg", ".svn", ".env", ".env.local", ".env.production",
    ".npmrc", ".pypirc", "config.json", "credentials.json", "secrets.json",
    "id_rsa", "id_ed25519", "dockerfile", "requirements.txt",
    "pyproject.toml", "package.json", "package-lock.json",
}
_BLOCKED_EXTENSIONS = {
    ".bat", ".cmd", ".dll", ".exe", ".key", ".pem", ".p12", ".pfx",
    ".php", ".py", ".pyc", ".ps1", ".sh", ".so",
}
_SECRET_PATTERNS = (
    re.compile(r"(?i)\b(?:nvapi-[a-z0-9_-]{20,}|sk-[a-z0-9]{20,}|"
               r"gh[pousr]_[a-z0-9]{20,}|akia[0-9a-z]{16})\b"),
    re.compile(
        r"""(?i)\b(?:api[_-]?key|client[_-]?secret|access[_-]?token|"""
        r"""private[_-]?key)\b\s*["']?\s*[:=]\s*["'][^"']{12,}["']"""
    ),
)
_MAX_DEPLOYMENT_BYTES = artifact_service.MAX_ARTIFACT_BYTES


def _connect(db_path):
    conn = sqlite3.connect(db_path, timeout=30)
    conn.row_factory = sqlite3.Row
    return conn


def init_schema(connection):
    connection.executescript("""
    CREATE TABLE IF NOT EXISTS agent_deployments(
        id TEXT PRIMARY KEY,
        deployment_uuid TEXT NOT NULL UNIQUE,
        agent_session_id INTEGER NOT NULL,
        artifact_id TEXT NOT NULL,
        owner_user_id INTEGER NOT NULL,
        title TEXT NOT NULL,
        entrypoint TEXT NOT NULL,
        visibility TEXT NOT NULL DEFAULT 'private'
            CHECK(visibility IN ('private','public')),
        status TEXT NOT NULL DEFAULT 'stopped'
            CHECK(status IN ('stopped','running')),
        current_version INTEGER NOT NULL DEFAULT 1,
        created_at REAL NOT NULL,
        updated_at REAL NOT NULL,
        UNIQUE(agent_session_id,artifact_id));
    CREATE INDEX IF NOT EXISTS idx_agent_deployments_owner_updated
        ON agent_deployments(owner_user_id,updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_agent_deployments_uuid_status
        ON agent_deployments(deployment_uuid,status,visibility);
    CREATE INDEX IF NOT EXISTS idx_agent_deployments_session
        ON agent_deployments(agent_session_id,created_at);
    CREATE TABLE IF NOT EXISTS agent_deployment_versions(
        deployment_id TEXT NOT NULL,
        version INTEGER NOT NULL,
        artifact_version INTEGER NOT NULL,
        entrypoint TEXT NOT NULL,
        created_at REAL NOT NULL,
        PRIMARY KEY(deployment_id,version));
    CREATE INDEX IF NOT EXISTS idx_agent_deployment_versions_latest
        ON agent_deployment_versions(deployment_id,version DESC);
    CREATE TABLE IF NOT EXISTS agent_deployment_assets(
        deployment_id TEXT NOT NULL,
        deployment_version INTEGER NOT NULL,
        relative_path TEXT NOT NULL,
        content_type TEXT NOT NULL,
        file_size INTEGER NOT NULL,
        checksum TEXT NOT NULL,
        PRIMARY KEY(deployment_id,deployment_version,relative_path));
    CREATE INDEX IF NOT EXISTS idx_agent_deployment_assets_path
        ON agent_deployment_assets(deployment_id,deployment_version,relative_path);
    """)


def _safe_relative_path(value):
    if not isinstance(value, str):
        return None
    value = value.replace("\\", "/").strip()
    if (not value or value.startswith("/") or "\x00" in value or
            len(value.encode("utf-8")) > 512):
        return None
    parts = value.split("/")
    if any(part in ("", ".", "..") for part in parts):
        return None
    return "/".join(parts)


def _is_publishable_path(path):
    safe_path = _safe_relative_path(path)
    if not safe_path or any(part.startswith(".") for part in safe_path.split("/")):
        return False
    basename = safe_path.rsplit("/", 1)[-1].lower()
    extension = os.path.splitext(basename)[1]
    return (
        basename not in _BLOCKED_NAMES
        and extension not in _BLOCKED_EXTENSIONS
        and (extension in _STATIC_EXTENSIONS or extension in _HTML_EXTENSIONS)
    )


def _has_secret(content, path):
    extension = os.path.splitext(path)[1].lower()
    if extension not in {
        ".css", ".html", ".htm", ".js", ".json", ".mjs", ".svg",
        ".txt", ".xml", ".webmanifest",
    }:
        return False
    try:
        text = content.decode("utf-8")
    except UnicodeDecodeError:
        return True
    return any(pattern.search(text) for pattern in _SECRET_PATTERNS)


def _manifest_for_artifact(db_path, storage_dir, owner_user_id, artifact,
                           requested_entrypoint=None):
    if artifact.get("type") != "website":
        raise ValueError("Nur Website-Artefakte können veröffentlicht werden.")
    version = int(artifact.get("current_version") or 0)
    files = artifact_service.get_files(
        db_path, owner_user_id, artifact["id"], version)
    if not files:
        raise ValueError("Das Website-Artefakt enthält keine Dateien.")
    metadata = artifact.get("metadata")
    if not isinstance(metadata, dict):
        try:
            metadata = json.loads(artifact.get("metadata") or "{}")
        except (TypeError, ValueError):
            metadata = {}
    if requested_entrypoint:
        entrypoint = _safe_relative_path(requested_entrypoint)
    else:
        metadata_entry = metadata.get("entry") if isinstance(metadata, dict) else None
        candidate = _safe_relative_path(metadata_entry)
        file_paths = {row["path"] for row in files}
        entrypoint = (
            candidate if candidate in file_paths
            and candidate.lower().endswith((".html", ".htm"))
            else "index.html"
        )
    if not entrypoint or not entrypoint.lower().endswith((".html", ".htm")):
        raise ValueError("Der Website-Einstiegspunkt muss eine HTML-Datei sein.")

    manifest = []
    total_size = 0
    entry_found = False
    for row in files:
        path = _safe_relative_path(row.get("path"))
        if not path or not _is_publishable_path(path):
            continue
        if row.get("size", 0) > artifact_service.MAX_FILE_BYTES:
            raise ValueError("Eine Website-Datei überschreitet das Größenlimit.")
        stored = artifact_service.get_file(
            db_path, storage_dir, owner_user_id, artifact["id"], version, path)
        if not stored:
            raise ValueError("Eine Website-Datei fehlt in der gespeicherten Version.")
        content, mime = stored
        checksum = hashlib.sha256(content).hexdigest()
        if checksum != row.get("sha256") or len(content) != int(row.get("size") or 0):
            raise ValueError("Eine Website-Datei stimmt nicht mit ihrem gespeicherten Hash überein.")
        if _has_secret(content, path):
            raise ValueError("Eine mögliche Zugangsinformation wurde in %s erkannt." % path)
        total_size += len(content)
        if total_size > _MAX_DEPLOYMENT_BYTES:
            raise ValueError("Die veröffentlichbaren Dateien überschreiten 20 MB.")
        content_type = mime or mimetypes.guess_type(path)[0] or "application/octet-stream"
        manifest.append({
            "relative_path": path,
            "content_type": content_type,
            "file_size": len(content),
            "checksum": checksum,
        })
        if path == entrypoint:
            entry_found = True
    if not entry_found:
        raise ValueError(
            "Kein gültiger Website-Einstiegspunkt gefunden. "
            "Die angegebene HTML-Datei muss in der gespeicherten Version vorhanden sein."
        )
    if not manifest:
        raise ValueError("Das Website-Artefakt enthält keine unterstützten statischen Dateien.")
    return version, entrypoint, manifest


def _write_version(connection, deployment_id, version, artifact_version,
                   entrypoint, manifest, now):
    connection.execute(
        "INSERT INTO agent_deployment_versions(deployment_id,version,artifact_version,"
        "entrypoint,created_at) VALUES(?,?,?,?,?)",
        (deployment_id, version, artifact_version, entrypoint, now),
    )
    connection.executemany(
        "INSERT INTO agent_deployment_assets(deployment_id,deployment_version,"
        "relative_path,content_type,file_size,checksum) VALUES(?,?,?,?,?,?)",
        [
            (
                deployment_id, version, item["relative_path"],
                item["content_type"], item["file_size"], item["checksum"],
            )
            for item in manifest
        ],
    )


def start_deployment(db_path, storage_dir, owner_user_id, agent_uuid,
                     artifact_id, entrypoint=None):
    session = agent_library_service.get_owned_session(
        db_path, agent_uuid, owner_user_id)
    if not session or session["archived"]:
        raise ValueError("Das Agent-Projekt wurde nicht gefunden.")
    artifact = artifact_service._artifact_row(db_path, owner_user_id, artifact_id)
    if (not artifact or str(artifact["chat_id"]) != str(session["chat_id"])):
        raise ValueError("Das Website-Artefakt gehört nicht zu diesem Agent-Projekt.")
    conn = _connect(db_path)
    try:
        with conn:
            existing = conn.execute(
                "SELECT d.id,d.deployment_uuid,d.current_version,d.entrypoint,"
                "v.artifact_version "
                "FROM agent_deployments AS d JOIN agent_deployment_versions AS v "
                "ON v.deployment_id=d.id AND v.version=d.current_version "
                "WHERE d.agent_session_id=? AND d.artifact_id=? AND d.owner_user_id=?",
                (session["id"], artifact_id, owner_user_id),
            ).fetchone()
            now = time.time()
            if existing:
                existing_artifact = dict(artifact)
                existing_artifact["current_version"] = int(existing["artifact_version"])
                artifact_version, validated_entrypoint, manifest = _manifest_for_artifact(
                    db_path, storage_dir, owner_user_id, existing_artifact,
                    existing["entrypoint"])
                conn.execute(
                    "UPDATE agent_deployments SET entrypoint=? WHERE id=?",
                    (validated_entrypoint, existing["id"]),
                )
                conn.execute(
                    "UPDATE agent_deployments SET status='running',updated_at=? "
                    "WHERE id=? AND owner_user_id=?",
                    (now, existing["id"], owner_user_id),
                )
                deployment_id = existing["id"]
                deployment_uuid = existing["deployment_uuid"]
            else:
                artifact_version, validated_entrypoint, manifest = _manifest_for_artifact(
                    db_path, storage_dir, owner_user_id, artifact, entrypoint)
                other = conn.execute(
                    "SELECT 1 FROM agent_deployments WHERE agent_session_id=? LIMIT 1",
                    (session["id"],),
                ).fetchone()
                deployment_id = agent_library_service._new_uuid()
                deployment_uuid = (
                    agent_library_service._new_uuid() if other
                    else session["agent_uuid"]
                )
                conn.execute(
                    "INSERT INTO agent_deployments(id,deployment_uuid,agent_session_id,"
                    "artifact_id,owner_user_id,title,entrypoint,visibility,status,"
                    "current_version,created_at,updated_at) "
                    "VALUES(?,?,?,?,?,?,?,'private','running',1,?,?)",
                    (
                        deployment_id, deployment_uuid, session["id"], artifact_id,
                        owner_user_id, artifact["title"], validated_entrypoint, now, now,
                    ),
                )
                _write_version(
                    conn, deployment_id, 1, artifact_version,
                    validated_entrypoint, manifest, now,
                )
            result = conn.execute(
                "SELECT id,deployment_uuid,title,entrypoint,visibility,status,current_version,"
                "created_at,updated_at FROM agent_deployments "
                "WHERE id=? AND owner_user_id=?",
                (deployment_id, owner_user_id),
            ).fetchone()
            return dict(result)
    finally:
        conn.close()


def publish_deployment(db_path, storage_dir, owner_user_id,
                       deployment_uuid, entrypoint=None):
    if not agent_library_service.is_uuid(deployment_uuid):
        return None
    conn = _connect(db_path)
    try:
        current = conn.execute(
            "SELECT d.*,s.agent_uuid,a.type AS artifact_type,a.title AS artifact_title,"
            "s.chat_id AS session_chat_id,a.chat_id AS artifact_chat_id,"
            "a.current_version AS artifact_current_version,"
            "a.metadata AS artifact_metadata "
            "FROM agent_deployments AS d "
            "JOIN agent_sessions AS s ON s.id=d.agent_session_id "
            "JOIN artifacts AS a ON a.id=d.artifact_id AND a.user_id=d.owner_user_id "
            "WHERE d.deployment_uuid=? AND d.owner_user_id=?",
            (deployment_uuid.lower(), owner_user_id),
        ).fetchone()
    finally:
        conn.close()
    if not current:
        return None
    if (current["artifact_type"] != "website"
            or str(current["artifact_chat_id"]) != str(current["session_chat_id"])):
        return None
    artifact = {
        "id": current["artifact_id"],
        "type": current["artifact_type"],
        "title": current["artifact_title"],
        "chat_id": current["artifact_chat_id"],
        "current_version": current["artifact_current_version"],
        "metadata": current["artifact_metadata"],
    }
    artifact_version, validated_entrypoint, manifest = _manifest_for_artifact(
        db_path, storage_dir, owner_user_id, artifact, entrypoint)
    now = time.time()
    conn = _connect(db_path)
    try:
        with conn:
            latest = conn.execute(
                "SELECT current_version FROM agent_deployments "
                "WHERE id=? AND owner_user_id=?",
                (current["id"], owner_user_id),
            ).fetchone()
            if not latest:
                return None
            next_version = int(latest["current_version"]) + 1
            _write_version(
                conn, current["id"], next_version, artifact_version,
                validated_entrypoint, manifest, now,
            )
            conn.execute(
                "UPDATE agent_deployments SET title=?,entrypoint=?,current_version=?,"
                "status='running',updated_at=? WHERE id=? AND owner_user_id=?",
                (
                    artifact["title"], validated_entrypoint, next_version,
                    now, current["id"], owner_user_id,
                ),
            )
            row = conn.execute(
                "SELECT id,deployment_uuid,title,entrypoint,visibility,status,"
                "current_version,created_at,updated_at FROM agent_deployments "
                "WHERE id=? AND owner_user_id=?",
                (current["id"], owner_user_id),
            ).fetchone()
            return dict(row) if row else None
    finally:
        conn.close()


def stop_deployment(db_path, owner_user_id, deployment_uuid):
    if not agent_library_service.is_uuid(deployment_uuid):
        return False
    conn = _connect(db_path)
    try:
        with conn:
            cursor = conn.execute(
                "UPDATE agent_deployments SET status='stopped',updated_at=? "
                "WHERE deployment_uuid=? AND owner_user_id=?",
                (time.time(), deployment_uuid.lower(), owner_user_id),
            )
        return cursor.rowcount == 1
    finally:
        conn.close()


def set_visibility(db_path, owner_user_id, deployment_uuid, visibility,
                   confirmed=False):
    if visibility not in ("private", "public"):
        raise ValueError("Ungültige Sichtbarkeit.")
    if visibility == "public" and confirmed is not True:
        raise ValueError("Die öffentliche Freigabe muss ausdrücklich bestätigt werden.")
    if not agent_library_service.is_uuid(deployment_uuid):
        return None
    conn = _connect(db_path)
    try:
        with conn:
            cursor = conn.execute(
                "UPDATE agent_deployments SET visibility=?,updated_at=? "
                "WHERE deployment_uuid=? AND owner_user_id=?",
                (visibility, time.time(), deployment_uuid.lower(), owner_user_id),
            )
        if cursor.rowcount != 1:
            return None
        row = conn.execute(
            "SELECT id,deployment_uuid,title,entrypoint,visibility,status,current_version,"
            "created_at,updated_at FROM agent_deployments "
            "WHERE deployment_uuid=? AND owner_user_id=?",
            (deployment_uuid.lower(), owner_user_id),
        ).fetchone()
        return dict(row) if row else None
    finally:
        conn.close()


def rollback_deployment(db_path, owner_user_id, deployment_uuid, source_version):
    if not agent_library_service.is_uuid(deployment_uuid):
        return None
    conn = _connect(db_path)
    try:
        with conn:
            deployment = conn.execute(
                "SELECT id,current_version FROM agent_deployments "
                "WHERE deployment_uuid=? AND owner_user_id=?",
                (deployment_uuid.lower(), owner_user_id),
            ).fetchone()
            if not deployment:
                return None
            source = conn.execute(
                "SELECT artifact_version,entrypoint FROM agent_deployment_versions "
                "WHERE deployment_id=? AND version=?",
                (deployment["id"], int(source_version)),
            ).fetchone()
            if not source:
                return False
            assets = conn.execute(
                "SELECT relative_path,content_type,file_size,checksum "
                "FROM agent_deployment_assets WHERE deployment_id=? AND deployment_version=?",
                (deployment["id"], int(source_version)),
            ).fetchall()
            if not assets:
                return False
            next_version = int(deployment["current_version"]) + 1
            now = time.time()
            _write_version(
                conn, deployment["id"], next_version, source["artifact_version"],
                source["entrypoint"], [dict(row) for row in assets], now,
            )
            conn.execute(
                "UPDATE agent_deployments SET entrypoint=?,current_version=?,updated_at=? "
                "WHERE id=? AND owner_user_id=?",
                (
                    source["entrypoint"], next_version, now,
                    deployment["id"], owner_user_id,
                ),
            )
            row = conn.execute(
                "SELECT id,deployment_uuid,title,entrypoint,visibility,status,current_version,"
                "created_at,updated_at FROM agent_deployments "
                "WHERE id=? AND owner_user_id=?",
                (deployment["id"], owner_user_id),
            ).fetchone()
            return dict(row) if row else None
    finally:
        conn.close()


def delete_deployment(db_path, owner_user_id, deployment_uuid):
    if not agent_library_service.is_uuid(deployment_uuid):
        return False
    conn = _connect(db_path)
    try:
        with conn:
            row = conn.execute(
                "SELECT id FROM agent_deployments "
                "WHERE deployment_uuid=? AND owner_user_id=?",
                (deployment_uuid.lower(), owner_user_id),
            ).fetchone()
            if not row:
                return False
            conn.execute(
                "DELETE FROM agent_deployment_assets WHERE deployment_id=?",
                (row["id"],),
            )
            conn.execute(
                "DELETE FROM agent_deployment_versions WHERE deployment_id=?",
                (row["id"],),
            )
            conn.execute(
                "DELETE FROM agent_deployments WHERE id=? AND owner_user_id=?",
                (row["id"], owner_user_id),
            )
        return True
    finally:
        conn.close()


def _deployment_for_access(connection, deployment_uuid, viewer_user_id):
    if not agent_library_service.is_uuid(deployment_uuid):
        return None
    row = connection.execute(
        "SELECT d.id,d.deployment_uuid,d.agent_session_id,d.artifact_id,"
        "d.owner_user_id,d.title,d.entrypoint,d.visibility,d.status,d.current_version,"
        "v.artifact_version,v.entrypoint AS version_entrypoint "
        "FROM agent_deployments AS d "
        "JOIN agent_deployment_versions AS v "
        "ON v.deployment_id=d.id AND v.version=d.current_version "
        "JOIN agent_sessions AS s ON s.id=d.agent_session_id "
        "AND s.owner_user_id=d.owner_user_id "
        "JOIN artifacts AS a ON a.id=d.artifact_id AND a.user_id=d.owner_user_id "
        "WHERE d.deployment_uuid=? AND d.status='running' "
        "AND (d.visibility='public' OR d.owner_user_id=?)",
        (deployment_uuid.lower(), viewer_user_id),
    ).fetchone()
    return dict(row) if row else None


def accessible_deployment(db_path, deployment_uuid, viewer_user_id=None):
    conn = _connect(db_path)
    try:
        return _deployment_for_access(conn, deployment_uuid, viewer_user_id)
    finally:
        conn.close()


def read_asset(db_path, storage_dir, deployment_uuid, relative_path,
               viewer_user_id=None):
    safe_path = _safe_relative_path(relative_path)
    if not safe_path or not _is_publishable_path(safe_path):
        return None
    conn = _connect(db_path)
    try:
        deployment = _deployment_for_access(conn, deployment_uuid, viewer_user_id)
        if not deployment:
            return None
        row = conn.execute(
            "SELECT relative_path,content_type,file_size,checksum "
            "FROM agent_deployment_assets WHERE deployment_id=? "
            "AND deployment_version=? AND relative_path=?",
            (
                deployment["id"], deployment["current_version"], safe_path,
            ),
        ).fetchone()
        if not row:
            return None
        stored = artifact_service.get_file(
            db_path, storage_dir, deployment["owner_user_id"],
            deployment["artifact_id"], deployment["artifact_version"], safe_path,
        )
        if not stored:
            return None
        content, mime = stored
        if (len(content) != row["file_size"]
                or hashlib.sha256(content).hexdigest() != row["checksum"]):
            return None
        return {
            "content": content,
            "content_type": row["content_type"] or mime,
            "path": safe_path,
            "deployment": deployment,
        }
    finally:
        conn.close()


def _base_url(origin, deployment_uuid, entrypoint):
    folder = os.path.dirname(entrypoint.replace("\\", "/"))
    suffix = folder + "/" if folder else ""
    return "%s/%s/%s" % (origin.rstrip("/"), deployment_uuid, suffix)


def _origin_for_assets(origin, deployment_uuid):
    return "%s/%s/" % (origin.rstrip("/"), deployment_uuid)


class _PreviewInjector(HTMLParser):
    def __init__(self, source, injection):
        super().__init__(convert_charrefs=False)
        self.source = source
        self.injection = injection
        self.output = []
        self.inserted = False
        self.has_head = bool(re.search(r"<head\b", source, re.IGNORECASE))
        self.has_html = bool(re.search(r"<html\b", source, re.IGNORECASE))

    def handle_starttag(self, tag, attrs):
        self.output.append(self.get_starttag_text())
        if tag.lower() == "head" and not self.inserted:
            self.output.append(self.injection)
            self.inserted = True
        elif tag.lower() == "html" and not self.has_head and not self.inserted:
            self.output.append("<head>" + self.injection + "</head>")
            self.inserted = True
        elif tag.lower() == "body" and not self.inserted:
            self.output.append("<head>" + self.injection + "</head>")
            self.inserted = True

    def handle_startendtag(self, tag, attrs):
        self.output.append(self.get_starttag_text())
        if tag.lower() == "head" and not self.inserted:
            self.output.append(self.injection)
            self.inserted = True

    def handle_endtag(self, tag):
        self.output.append("</%s>" % tag)

    def handle_data(self, data):
        self.output.append(data)

    def handle_entityref(self, name):
        self.output.append("&%s;" % name)

    def handle_charref(self, name):
        self.output.append("&#%s;" % name)

    def handle_comment(self, data):
        self.output.append("<!--%s-->" % data)

    def handle_decl(self, decl):
        self.output.append("<!%s>" % decl)

    def handle_pi(self, data):
        self.output.append("<?%s>" % data)

    def unknown_decl(self, data):
        self.output.append("<![%s]>" % data)

    def render(self):
        self.feed(self.source)
        self.close()
        rendered = "".join(self.output)
        if self.inserted:
            return rendered
        if self.has_html:
            return re.sub(
                r"(<html\b[^>]*>)",
                lambda match: match.group(1) + "<head>" + self.injection + "</head>",
                rendered, count=1, flags=re.IGNORECASE,
            )
        return "<!doctype html><html><head>" + self.injection + "</head><body>" + rendered + "</body></html>"


def _preview_injection(origin, deployment_uuid, path):
    base = _base_url(origin, deployment_uuid, path)
    asset_root = _origin_for_assets(origin, deployment_uuid)
    allowed_assets = asset_root.replace("'", "%27")
    policy = (
        "default-src 'none'; "
        "script-src 'unsafe-inline' %s; "
        "style-src 'unsafe-inline' %s; "
        "img-src data: blob: %s; "
        "font-src data: %s; "
        "media-src data: %s; "
        "connect-src 'none'; object-src 'none'; frame-src 'none'; "
        "form-action 'none'; base-uri %s; frame-ancestors 'none'"
    ) % (
        allowed_assets, allowed_assets, allowed_assets,
        allowed_assets, allowed_assets, allowed_assets,
    )
    prefix = "/" + deployment_uuid + "/"
    bridge = (
        "(function(){var allowedOrigin=%s;var routePrefix=%s;"
        "document.addEventListener('click',function(event){"
        "var node=event.target;while(node&&node.tagName!=='A'){node=node.parentNode;}"
        "if(!node||!node.href){return;}var target;"
        "try{target=new URL(node.href,document.baseURI);}catch(error){event.preventDefault();return;}"
        "if(target.origin!==allowedOrigin){event.preventDefault();return;}"
        "if(target.pathname.indexOf(routePrefix)!==0){event.preventDefault();return;}"
        "var path;try{path=decodeURIComponent(target.pathname.slice(routePrefix.length));}"
        "catch(error){event.preventDefault();return;}"
        "if(/\\.(html?)$/i.test(path)){event.preventDefault();"
        "parent.postMessage({type:'openchat-site-page',path:path},'*');}"
        "},true);})();"
    ) % (_json_script_value(origin), _json_script_value(prefix))
    injected = (
        '<meta http-equiv="Content-Security-Policy" content="%s">'
        '<base href="%s">'
        '<script>%s</script>'
    ) % (
        html.escape(policy, quote=True),
        html.escape(base, quote=True),
        bridge.replace("</", "<\\/"),
    )
    return injected


def sandbox_document(content, origin, deployment_uuid, path):
    if not isinstance(content, bytes):
        return None
    origin = normalize_origin(origin)
    if not origin or not agent_library_service.is_uuid(deployment_uuid):
        return None
    try:
        source = content.decode("utf-8")
    except UnicodeDecodeError:
        return None
    injection = _preview_injection(origin, deployment_uuid, path)
    parser = _PreviewInjector(source, injection)
    try:
        return parser.render().encode("utf-8")
    except (ValueError, AssertionError):
        return None


def _json_script_value(value):
    return (
        json.dumps(value, ensure_ascii=True)
        .replace("<", "\\u003c")
        .replace(">", "\\u003e")
        .replace("&", "\\u0026")
    )


def normalize_origin(origin):
    try:
        parsed = urllib.parse.urlsplit(str(origin or ""))
        port = parsed.port
    except ValueError:
        return None
    if (parsed.scheme not in ("http", "https") or not parsed.netloc
            or parsed.username is not None or parsed.password is not None
            or parsed.path or parsed.query or parsed.fragment
            or (port is not None and not 1 <= port <= 65535)):
        return None
    host = parsed.hostname or ""
    try:
        ipaddress.ip_address(host)
    except ValueError:
        if not re.fullmatch(r"[a-zA-Z0-9.-]+", host):
            return None
    return "%s://%s" % (parsed.scheme, parsed.netloc)


def wrapper_document(deployment_uuid, entrypoint, request_origin):
    if not agent_library_service.is_uuid(deployment_uuid):
        return None
    origin = normalize_origin(request_origin)
    if not origin:
        return None
    endpoint = "/api/agent/deployments/%s/content?path=" % deployment_uuid
    initial_path = _json_script_value(entrypoint)
    api_path = _json_script_value(endpoint)
    document = """<!doctype html>
<html lang="de"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>OpenChat Website</title>
<style>
html,body{height:100%%;margin:0;background:#111;color:#eee;font:14px/1.5 system-ui,sans-serif}
body{display:flex;flex-direction:column}
#status{padding:9px 14px;color:#bbb}
#preview{display:block;flex:1;width:100%%;min-height:0;border:0;background:#fff}
[hidden]{display:none!important}
</style></head><body>
<div id="status" role="status" aria-live="polite">Website wird geladen …</div>
<iframe id="preview" title="Isolierte Website-Vorschau" sandbox="allow-scripts"
referrerpolicy="no-referrer"></iframe>
<script>
(function(){
var frame=document.getElementById("preview");
var status=document.getElementById("status");
var endpoint=%s;
function show(path){
  var xhr=new XMLHttpRequest();
  xhr.open("GET",endpoint+encodeURIComponent(path),true);
  xhr.setRequestHeader("Accept","application/json");
  xhr.onreadystatechange=function(){
    if(xhr.readyState!==4){return;}
    var data=null;
    try{data=JSON.parse(xhr.responseText);}catch(error){}
    if(xhr.status<200||xhr.status>=300||!data||typeof data.html!=="string"){
      status.textContent="Diese Seite ist nicht verfügbar oder existiert nicht.";
      return;
    }
    frame.srcdoc=data.html;
    status.hidden=true;
  };
  xhr.onerror=function(){
    status.textContent="Diese Seite ist nicht verfügbar oder existiert nicht.";
  };
  xhr.send(null);
}
window.addEventListener("message",function(event){
  if(event.source!==frame.contentWindow||!event.data||
     event.data.type!=="openchat-site-page"||
     typeof event.data.path!=="string"||event.data.path.length>512){return;}
  show(event.data.path);
});
show(%s);
})();
</script></body></html>""" % (api_path, initial_path)
    return document.encode("utf-8")


def resolve_route_path(db_path, deployment_uuid, route_path, viewer_user_id=None):
    deployment = accessible_deployment(db_path, deployment_uuid, viewer_user_id)
    if not deployment:
        return None
    route_path = urllib.parse.unquote(str(route_path or ""))
    if not route_path:
        return deployment["version_entrypoint"]
    if route_path.endswith("/"):
        route_path = route_path.rstrip("/") + "/index.html"
    safe_path = _safe_relative_path(route_path)
    if not safe_path:
        return None
    if safe_path.lower().endswith((".html", ".htm")):
        return safe_path
    return safe_path


def resolve_html_path(deployment, requested_path):
    if not deployment:
        return None
    if not requested_path:
        return deployment["version_entrypoint"]
    safe_path = _safe_relative_path(requested_path)
    if not safe_path or not is_html_path(safe_path):
        return None
    return safe_path


def is_html_path(path):
    return isinstance(path, str) and path.lower().endswith((".html", ".htm"))
