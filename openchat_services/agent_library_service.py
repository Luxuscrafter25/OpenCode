"""Persistent, owner-scoped Agent Library projects."""

import json
import re
import sqlite3
import time
import uuid


_UUID_PATTERN = re.compile(
    r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-"
    r"[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
)
_ACTIVE_STATES = ("RECEIVED", "PLANNING", "EXECUTING", "VERIFYING", "FINALIZING")
_PROJECT_TYPES = {
    "website", "code_project", "document", "presentation",
    "spreadsheet", "data_analysis", "diagram", "other",
}
_PROJECT_STATUSES = {
    "draft", "in_progress", "ready", "stopped", "error", "publication_pending",
}
_SORTS = {"updated_at", "created_at"}


def is_uuid(value):
    if not isinstance(value, str) or not _UUID_PATTERN.fullmatch(value):
        return False
    try:
        parsed = uuid.UUID(value)
    except (ValueError, AttributeError):
        return False
    return parsed.variant == uuid.RFC_4122 and str(parsed) == value.lower()


def _new_uuid():
    return str(uuid.uuid4())


def _connect(db_path):
    conn = sqlite3.connect(db_path, timeout=30)
    conn.row_factory = sqlite3.Row
    return conn


def init_schema(connection):
    connection.executescript("""
    CREATE TABLE IF NOT EXISTS agent_sessions(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        agent_uuid TEXT NOT NULL UNIQUE,
        chat_id TEXT NOT NULL UNIQUE,
        owner_user_id INTEGER NOT NULL,
        created_at REAL NOT NULL,
        updated_at REAL NOT NULL,
        archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1)));
    CREATE INDEX IF NOT EXISTS idx_agent_sessions_owner_updated
        ON agent_sessions(owner_user_id,updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_agent_sessions_chat_owner
        ON agent_sessions(chat_id,owner_user_id);
    """)
    rows = connection.execute(
        "SELECT DISTINCT r.chat_id,r.user_id FROM agent_runs AS r "
        "JOIN chats AS c ON CAST(c.id AS TEXT)=r.chat_id AND c.user_id=r.user_id "
        "WHERE r.chat_id<>''"
    ).fetchall()
    for row in rows:
        _ensure_session(connection, row["chat_id"], row["user_id"], False)
    run_columns = {
        row["name"] for row in connection.execute("PRAGMA table_info(agent_runs)")
    }
    if "agent_session_id" not in run_columns:
        connection.execute("ALTER TABLE agent_runs ADD COLUMN agent_session_id INTEGER")
    connection.execute(
        "UPDATE agent_runs SET agent_session_id=("
        "SELECT s.id FROM agent_sessions AS s WHERE s.chat_id=agent_runs.chat_id "
        "AND s.owner_user_id=agent_runs.user_id) "
        "WHERE agent_session_id IS NULL AND EXISTS("
        "SELECT 1 FROM agent_sessions AS s WHERE s.chat_id=agent_runs.chat_id "
        "AND s.owner_user_id=agent_runs.user_id)"
    )
    connection.execute(
        "CREATE INDEX IF NOT EXISTS idx_agent_runs_session_updated "
        "ON agent_runs(agent_session_id,updated_at DESC)"
    )


def _ensure_session(connection, chat_id, owner_user_id, touch):
    chat_id = str(chat_id or "").strip()
    try:
        chat_number = int(chat_id)
        owner_user_id = int(owner_user_id)
    except (TypeError, ValueError):
        return None
    if chat_number <= 0 or owner_user_id <= 0:
        return None
    owned_chat = connection.execute(
        "SELECT id FROM chats WHERE id=? AND user_id=?",
        (chat_number, owner_user_id),
    ).fetchone()
    if not owned_chat:
        return None

    now = time.time()
    connection.execute(
        "INSERT OR IGNORE INTO agent_sessions(agent_uuid,chat_id,owner_user_id,"
        "created_at,updated_at) VALUES(?,?,?,?,?)",
        (_new_uuid(), str(chat_number), owner_user_id, now, now),
    )
    if touch:
        connection.execute(
            "UPDATE agent_sessions SET updated_at=? WHERE chat_id=? AND owner_user_id=?",
            (now, str(chat_number), owner_user_id),
        )
    row = connection.execute(
        "SELECT id,agent_uuid,chat_id,owner_user_id,created_at,updated_at,archived "
        "FROM agent_sessions WHERE chat_id=? AND owner_user_id=?",
        (str(chat_number), owner_user_id),
    ).fetchone()
    if not row or not is_uuid(row["agent_uuid"]):
        raise RuntimeError("Die gespeicherte Agent-UUID ist ungültig.")
    return dict(row)


def ensure_session(db_path, chat_id, owner_user_id):
    conn = _connect(db_path)
    try:
        with conn:
            return _ensure_session(conn, chat_id, owner_user_id, True)
    finally:
        conn.close()


def get_owned_session(db_path, agent_uuid, owner_user_id):
    if not is_uuid(agent_uuid):
        return None
    conn = _connect(db_path)
    try:
        row = conn.execute(
            "SELECT s.id,s.agent_uuid,s.chat_id,s.owner_user_id,s.created_at,"
            "s.updated_at,s.archived,c.title FROM agent_sessions AS s "
            "JOIN chats AS c ON CAST(c.id AS TEXT)=s.chat_id "
            "AND c.user_id=s.owner_user_id "
            "WHERE s.agent_uuid=? AND s.owner_user_id=?",
            (agent_uuid.lower(), int(owner_user_id)),
        ).fetchone()
        return dict(row) if row else None
    finally:
        conn.close()


def archive_session(db_path, agent_uuid, owner_user_id):
    if not is_uuid(agent_uuid):
        return False
    conn = _connect(db_path)
    try:
        with conn:
            cursor = conn.execute(
                "UPDATE agent_sessions SET archived=1,updated_at=? "
                "WHERE agent_uuid=? AND owner_user_id=? AND NOT EXISTS("
                "SELECT 1 FROM agent_deployments AS d "
                "WHERE d.agent_session_id=agent_sessions.id AND d.status='running')",
                (time.time(), agent_uuid.lower(), int(owner_user_id)),
            )
        return cursor.rowcount == 1
    finally:
        conn.close()


def restore_session(db_path, agent_uuid, owner_user_id):
    if not is_uuid(agent_uuid):
        return False
    conn = _connect(db_path)
    try:
        with conn:
            cursor = conn.execute(
                "UPDATE agent_sessions SET archived=0,updated_at=? "
                "WHERE agent_uuid=? AND owner_user_id=?",
                (time.time(), agent_uuid.lower(), int(owner_user_id)),
            )
        return cursor.rowcount == 1
    finally:
        conn.close()


def list_projects(db_path, owner_user_id, query=None, project_type=None,
                  status=None, visibility=None, sort="updated_at",
                  limit=30, offset=0, archived=False):
    owner_user_id = int(owner_user_id)
    query = str(query or "").strip()[:100]
    project_type = str(project_type or "").strip()
    status = str(status or "").strip()
    visibility = str(visibility or "").strip()
    sort = str(sort or "updated_at").strip()
    if project_type and project_type not in _PROJECT_TYPES:
        raise ValueError("Ungültiger Projektfilter.")
    if status and status not in _PROJECT_STATUSES:
        raise ValueError("Ungültiger Statusfilter.")
    if visibility and visibility not in ("private", "public"):
        raise ValueError("Ungültiger Sichtbarkeitsfilter.")
    if sort not in _SORTS:
        raise ValueError("Ungültige Sortierung.")
    limit = max(1, min(int(limit), 50))
    offset = max(0, min(int(offset), 1000000))
    pattern = "%" + query.lower() + "%"
    active_marks = ",".join("?" for _ in _ACTIVE_STATES)
    type_rank = (
        "MAX(CASE a.type WHEN 'website' THEN 70 WHEN 'code_project' THEN 60 "
        "WHEN 'data_analysis' THEN 55 "
        "WHEN 'presentation' THEN 50 WHEN 'document' THEN 40 "
        "WHEN 'spreadsheet' THEN 30 WHEN 'diagram' THEN 20 ELSE 0 END)"
    )
    query_sql = """
        WITH latest_run AS (
            SELECT r.id,r.chat_id,r.user_id,r.state,r.task,r.updated_at
            FROM agent_runs AS r
            WHERE r.user_id=? AND r.id=(
                SELECT r2.id FROM agent_runs AS r2
                WHERE r2.user_id=r.user_id AND r2.chat_id=r.chat_id
                ORDER BY r2.updated_at DESC,r2.created_at DESC LIMIT 1)
        ),
        artifact_summary AS (
            SELECT a.chat_id,COUNT(*) AS artifact_count,
                SUM((SELECT COUNT(*) FROM artifact_files AS f
                     WHERE f.artifact_id=a.id AND f.version=a.current_version)) AS file_count,
                MAX(a.updated_at) AS artifact_updated_at,
                """ + type_rank + """ AS type_rank
            FROM artifacts AS a WHERE a.user_id=? GROUP BY a.chat_id
        ),
        deployment_summary AS (
            SELECT d.agent_session_id,COUNT(*) AS deployment_count,
                SUM(CASE WHEN d.status='running' THEN 1 ELSE 0 END) AS running_count,
                SUM(CASE WHEN d.status='stopped' THEN 1 ELSE 0 END) AS stopped_count,
                MAX(CASE WHEN d.visibility='public' THEN 1 ELSE 0 END)
                    AS has_public,
                MAX(d.updated_at) AS deployment_updated_at
            FROM agent_deployments AS d WHERE d.owner_user_id=?
            GROUP BY d.agent_session_id
        ),
        projects AS (
            SELECT s.id,s.agent_uuid,s.chat_id,s.owner_user_id,s.created_at,
                s.updated_at AS session_updated_at,c.title,
                COALESCE(lr.state,'') AS run_state,
                COALESCE(lr.task,'') AS last_task,
                COALESCE(lr.updated_at,0) AS run_updated_at,
                MAX(s.updated_at,COALESCE(lr.updated_at,0),
                    COALESCE(a.artifact_updated_at,0),
                    COALESCE(d.deployment_updated_at,0)) AS updated_at,
                COALESCE(a.artifact_count,0) AS artifact_count,
                COALESCE(a.file_count,0) AS file_count,
                COALESCE(d.deployment_count,0) AS deployment_count,
                COALESCE(d.running_count,0) AS running_count,
                COALESCE(d.stopped_count,0) AS stopped_count,
                COALESCE(d.has_public,0) AS has_public,
                CASE a.type_rank
                    WHEN 70 THEN 'website' WHEN 60 THEN 'code_project'
                    WHEN 55 THEN 'data_analysis'
                    WHEN 50 THEN 'presentation' WHEN 40 THEN 'document'
                    WHEN 30 THEN 'spreadsheet' WHEN 20 THEN 'diagram'
                    ELSE 'other' END AS project_type,
                CASE
                    WHEN COALESCE(d.running_count,0)>0 THEN 'ready'
                    WHEN COALESCE(lr.state,'') IN (""" + active_marks + """)
                        THEN 'in_progress'
                    WHEN COALESCE(lr.state,'')='FAILED' THEN 'error'
                    WHEN COALESCE(lr.state,'') IN ('BLOCKED','CANCELLED')
                        OR COALESCE(d.stopped_count,0)>0 THEN 'stopped'
                    WHEN COALESCE(a.artifact_count,0)>0
                        AND COALESCE(lr.state,'')='COMPLETED' THEN 'ready'
                    ELSE 'draft'
                END AS project_status,
                CASE WHEN COALESCE(d.has_public,0)>0 THEN 'public' ELSE 'private' END
                    AS visibility
            FROM agent_sessions AS s
            JOIN chats AS c ON CAST(c.id AS TEXT)=s.chat_id
                AND c.user_id=s.owner_user_id
            LEFT JOIN latest_run AS lr ON lr.chat_id=s.chat_id
                AND lr.user_id=s.owner_user_id
            LEFT JOIN artifact_summary AS a ON a.chat_id=s.chat_id
            LEFT JOIN deployment_summary AS d ON d.agent_session_id=s.id
            WHERE s.owner_user_id=? AND s.archived=?
        )
        SELECT * FROM projects
        WHERE (?='' OR lower(title) LIKE ? OR lower(agent_uuid) LIKE ?
            OR lower(last_task) LIKE ? OR EXISTS(
                SELECT 1 FROM artifacts AS searchable
                WHERE searchable.user_id=projects.owner_user_id
                    AND searchable.chat_id=projects.chat_id
                    AND lower(searchable.title) LIKE ?))
            AND (?='' OR project_type=?)
            AND (?='' OR project_status=?)
            AND (?='' OR visibility=?)
        ORDER BY """ + sort + """ DESC,created_at DESC,id DESC
        LIMIT ? OFFSET ?
    """
    params = (
        owner_user_id, owner_user_id, owner_user_id,
        *_ACTIVE_STATES, owner_user_id, int(bool(archived)),
        query, pattern, pattern, pattern, pattern,
        project_type, project_type, status, status, visibility, visibility,
        limit, offset,
    )
    conn = _connect(db_path)
    try:
        rows = [dict(row) for row in conn.execute(query_sql, params).fetchall()]
        if not rows:
            return {
                "projects": [], "limit": limit, "offset": offset,
                "has_more": False, "archived": bool(archived),
            }
        session_ids = [row["id"] for row in rows]
        chat_ids = [row["chat_id"] for row in rows]
        session_marks = ",".join("?" for _ in session_ids)
        chat_marks = ",".join("?" for _ in chat_ids)
        artifact_rows = conn.execute(
            "SELECT a.id,a.chat_id,a.title,a.type,a.status,a.current_version,"
            "a.metadata,a.created_at,a.updated_at,"
            "(SELECT COUNT(*) FROM artifact_files AS f "
            "WHERE f.artifact_id=a.id AND f.version=a.current_version) AS file_count,"
            "(SELECT v.summary FROM artifact_versions AS v "
            "WHERE v.artifact_id=a.id AND v.version=a.current_version) AS summary "
            "FROM artifacts AS a WHERE a.user_id=? AND a.chat_id IN (" + chat_marks + ") "
            "ORDER BY a.updated_at DESC,a.id",
            (owner_user_id, *chat_ids),
        ).fetchall()
        artifact_file_rows = conn.execute(
            "SELECT f.artifact_id,f.path,f.size,f.mime FROM artifact_files AS f "
            "JOIN artifacts AS a ON a.id=f.artifact_id AND a.current_version=f.version "
            "WHERE a.user_id=? AND a.chat_id IN (" + chat_marks + ") "
            "ORDER BY f.path",
            (owner_user_id, *chat_ids),
        ).fetchall()
        deployments = conn.execute(
            "SELECT d.id,d.deployment_uuid,d.agent_session_id,d.artifact_id,d.title,"
            "d.entrypoint,d.visibility,d.status,d.current_version,d.created_at,"
            "d.updated_at,a.type AS artifact_type "
            "FROM agent_deployments AS d JOIN artifacts AS a ON a.id=d.artifact_id "
            "AND a.user_id=d.owner_user_id "
            "WHERE d.owner_user_id=? AND d.agent_session_id IN (" + session_marks + ") "
            "ORDER BY d.created_at,d.id",
            (owner_user_id, *session_ids),
        ).fetchall()
        version_rows = conn.execute(
            "SELECT v.deployment_id,v.version,v.artifact_version,v.entrypoint,v.created_at "
            "FROM agent_deployment_versions AS v JOIN agent_deployments AS d "
            "ON d.id=v.deployment_id WHERE d.owner_user_id=? "
            "AND d.agent_session_id IN (" + session_marks + ") "
            "ORDER BY v.version DESC",
            (owner_user_id, *session_ids),
        ).fetchall()
        files_by_artifact = {}
        artifact_files_by_id = {}
        for file_row in artifact_file_rows:
            artifact_files_by_id.setdefault(file_row["artifact_id"], []).append({
                "path": file_row["path"],
                "size": int(file_row["size"] or 0),
                "mime": file_row["mime"],
            })
        for row in artifact_rows:
            item = dict(row)
            try:
                item["metadata"] = json.loads(item["metadata"])
            except (TypeError, ValueError):
                item["metadata"] = {}
            item["files"] = artifact_files_by_id.get(item["id"], [])
            files_by_artifact.setdefault(str(item["chat_id"]), []).append(item)
        versions_by_deployment = {}
        for row in version_rows:
            versions_by_deployment.setdefault(row["deployment_id"], []).append(dict(row))
        deployments_by_session = {}
        for row in deployments:
            item = dict(row)
            item["versions"] = versions_by_deployment.get(item["id"], [])
            deployments_by_session.setdefault(item["agent_session_id"], []).append(item)
        projects = []
        for row in rows:
            item = {
                "agent_uuid": row["agent_uuid"],
                "chat_id": int(row["chat_id"]),
                "title": row["title"],
                "description": str(row["last_task"] or "").strip()[:240],
                "project_type": row["project_type"],
                "status": row["project_status"],
                "visibility": row["visibility"],
                "file_count": int(row["file_count"] or 0),
                "artifact_count": int(row["artifact_count"] or 0),
                "created_at": row["created_at"],
                "updated_at": float(row["updated_at"] or 0),
                "artifacts": files_by_artifact.get(str(row["chat_id"]), []),
                "deployments": deployments_by_session.get(row["id"], []),
            }
            projects.append(item)
        has_more = len(projects) == limit
        return {
            "projects": projects,
            "limit": limit,
            "offset": offset,
            "has_more": has_more,
            "archived": bool(archived),
        }
    finally:
        conn.close()
