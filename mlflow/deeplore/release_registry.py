"""Releases: immutable versions of on-device file packages, stored in the tracking database.

A release is a package of files published together for embedded devices, named
by lowercase letters, digits and hyphens. Its name exists once its first version
does. Three tables live beside MLflow's own in the same database. They are
created on first use and are NOT part of MLflow's Alembic history, so the schema
revision MLflow verifies at startup is untouched.

- ``deeplore_release_versions``: one row per released ``(name, version)``; the
  primary key keeps a version from being released twice.
- ``deeplore_release_files``: one row per file of a version; the primary key
  ``(name, version, path)`` keeps a path from appearing twice in one version.
- ``deeplore_releases``: the lifecycle state of a release, like
  ``deeplore_datasets`` for datasets; a release without a row is not archived.

A version and all its files are written in one transaction, so a version
either has its complete file list or does not exist. Version and file rows are
never updated or deleted; archiving only hides a release and stops new
versions. The bytes live in the artifact store, not here.

Sections:
- Versions: the ``vMAJOR.MINOR`` numbering rule.
- Tables: version, file and lifecycle records.
- Lifecycle: archive and unarchive a release.
- Registration: write one version with its files.
- Queries: list releases and versions, read one release or version.

Verb paradigm: ``parse_*`` / ``build_*`` are pure, ``register_*`` and
``update_*`` write, ``get_*`` returns one record or ``None``, ``list_*`` returns
many; all return plain dicts.
"""

from __future__ import annotations

import re
import threading
import time
from typing import TYPE_CHECKING, Any, Optional
from weakref import WeakSet

import sqlalchemy
from sqlalchemy import BigInteger, Boolean, Column, String, Text
from sqlalchemy.orm import declarative_base

from mlflow.exceptions import MlflowException
from mlflow.protos.databricks_pb2 import (
    INVALID_PARAMETER_VALUE,
    RESOURCE_ALREADY_EXISTS,
    RESOURCE_DOES_NOT_EXIST,
)

if TYPE_CHECKING:
    from sqlalchemy.engine import Engine
    from sqlalchemy.orm import Session

    from mlflow.store.tracking.sqlalchemy_store import SqlAlchemyStore

# ===== Versions =====

NAME_PATTERN = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")
VERSION_PATTERN = re.compile(r"v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)")
FIRST_VERSION = "v1.0"
FILE_FIELDS: tuple[str, ...] = ("path", "md5", "size", "source")


def parse_version(version: str) -> tuple[int, int]:
    """Return ``(major, minor)`` of a ``vMAJOR.MINOR`` version.

    Raises:
        ValueError: If the version is not ``vMAJOR.MINOR`` without leading zeros.
    """
    match = VERSION_PATTERN.fullmatch(version) if isinstance(version, str) else None
    if match is None:
        raise ValueError(f"version {version!r} is not vMAJOR.MINOR, e.g. {FIRST_VERSION}")
    return int(match.group(1)), int(match.group(2))


def build_next_versions(latest: Optional[str]) -> list[str]:
    """Return the versions that may follow ``latest``: the next minor, then the next major.

    Args:
        latest: The latest released version, ``None`` before the first release.

    Returns:
        ``[FIRST_VERSION]`` for a new release, otherwise two candidates.
    """
    if latest is None:
        return [FIRST_VERSION]
    major, minor = parse_version(latest)
    return [f"v{major}.{minor + 1}", f"v{major + 1}.0"]


# ===== Tables =====

_Base = declarative_base()
_initialized_engines: WeakSet[Engine] = WeakSet()
_initialization_lock = threading.Lock()


class SqlReleaseVersion(_Base):
    """One released version of a file package.

    Owns the version's identity, change description and release time. It does
    not own the files, which are ``SqlReleaseFile`` rows, nor their bytes,
    which live in the artifact store.
    """

    __tablename__ = "deeplore_release_versions"

    name = Column(String(256), primary_key=True)
    version = Column(String(64), primary_key=True)
    changelog = Column(Text, nullable=False)
    # Milliseconds since the epoch at registration, which is the release time.
    release_time = Column(BigInteger, nullable=False)

    def to_dict(self) -> dict[str, Any]:
        """Return the row as a JSON-ready dict."""
        return {
            "name": self.name,
            "version": self.version,
            "changelog": self.changelog,
            "release_time": self.release_time,
        }


class SqlReleaseFile(_Base):
    """One file of a released version, as listed in its ``manifest.json``.

    Owns the file's package path, digest, size and provenance. It does not own
    the bytes, which live in the artifact store under the version directory.
    """

    __tablename__ = "deeplore_release_files"

    name = Column(String(256), primary_key=True)
    version = Column(String(64), primary_key=True)
    # Relative POSIX path inside the package.
    path = Column(String(1024), primary_key=True)
    md5 = Column(String(32), nullable=False)
    size = Column(BigInteger, nullable=False)
    # MLflow artifact URL or GitLab permalink the bytes were fetched from.
    source = Column(Text, nullable=False)

    def to_dict(self) -> dict[str, Any]:
        """Return the row as a JSON-ready dict."""
        return {"path": self.path, "md5": self.md5, "size": self.size, "source": self.source}


class SqlReleaseEntry(_Base):
    """The lifecycle state of one release, the counterpart of ``SqlDatasetEntry``.

    Owns whether the release is archived; the row is created the first time it
    is. It does not own versions, which are ``SqlReleaseVersion`` rows.
    """

    __tablename__ = "deeplore_releases"

    name = Column(String(256), primary_key=True)
    archived = Column(Boolean, nullable=False, default=False)
    # Milliseconds since the epoch of the last archive or unarchive.
    updated_at = Column(BigInteger, nullable=False)

    def to_dict(self) -> dict[str, Any]:
        """Return the row as a JSON-ready dict."""
        return {"name": self.name, "archived": bool(self.archived), "updated_at": self.updated_at}


def _session(store: SqlAlchemyStore) -> Any:
    """Open a managed session, creating the tables once per engine."""
    with _initialization_lock:
        if store.engine not in _initialized_engines:
            _Base.metadata.create_all(store.engine, checkfirst=True)
            _initialized_engines.add(store.engine)
    return store.ManagedSessionMaker()


def _now_ms() -> int:
    return int(time.time() * 1000)


def _find_latest_version(session: Session, name: str) -> Optional[SqlReleaseVersion]:
    rows = session.execute(
        sqlalchemy.select(SqlReleaseVersion).where(SqlReleaseVersion.name == name)
    ).scalars()
    return max(rows, key=lambda row: parse_version(row.version), default=None)


def _invalid(message: str) -> MlflowException:
    return MlflowException(message, error_code=INVALID_PARAMETER_VALUE)


def _is_archived(session: Session, name: str) -> bool:
    entry = session.get(SqlReleaseEntry, name)
    return bool(entry and entry.archived)


# ===== Lifecycle =====


def update_release_archived(store: SqlAlchemyStore, name: str, archived: bool) -> dict[str, Any]:
    """Archive or unarchive a release; its versions and files are kept either way.

    Args:
        store: The tracking server's SQL store.
        name: Release name.
        archived: The new state.

    Returns:
        The release's lifecycle row.

    Raises:
        MlflowException: If the release has no version, or is already in that state.
    """
    with _session(store) as session:
        if _find_latest_version(session, name) is None:
            raise MlflowException(f"unknown release {name!r}", error_code=RESOURCE_DOES_NOT_EXIST)
        if _is_archived(session, name) == archived:
            raise _invalid(f"release {name!r} is {'already' if archived else 'not'} archived")
        row = session.get(SqlReleaseEntry, name)
        if row is None:
            row = SqlReleaseEntry(name=name)
            session.add(row)
        row.archived = archived
        row.updated_at = _now_ms()
        session.flush()
        return row.to_dict()


# ===== Registration =====


def _validate_files(files: list[dict[str, Any]]) -> None:
    if not files:
        raise _invalid("a release version needs at least one file")
    for record in files:
        missing = [key for key in FILE_FIELDS if record.get(key) in (None, "")]
        if missing:
            raise _invalid(f"release file record misses field(s): {', '.join(missing)}")


def register_release_version(
    store: SqlAlchemyStore,
    name: str,
    version: str,
    changelog: str,
    files: list[dict[str, Any]],
) -> dict[str, Any]:
    """Register one version and its complete file list in one transaction.

    Args:
        store: The tracking server's SQL store.
        name: Release name.
        version: One of ``build_next_versions`` of the latest registered version.
        changelog: Non-empty change description.
        files: ``path``, ``md5``, ``size`` and ``source`` of every file.

    Returns:
        The version row with its files, ordered by path.

    Raises:
        MlflowException: If a field is invalid, the release is archived, the
            version is already released, or it does not directly follow the
            latest version.
    """
    if not isinstance(name, str) or NAME_PATTERN.fullmatch(name) is None:
        raise _invalid("release name must hold only lowercase letters, digits and single hyphens")
    try:
        parse_version(version)
    except ValueError as error:
        raise _invalid(str(error)) from error
    if not isinstance(changelog, str) or not changelog.strip():
        raise _invalid("changelog is required")
    _validate_files(files)

    with _session(store) as session:
        if store.engine.dialect.name == "sqlite":
            # Take the write lock before reading the latest version.
            session.execute(sqlalchemy.text("BEGIN IMMEDIATE"))
        if _is_archived(session, name):
            raise _invalid(f"release {name!r} is archived; unarchive it before releasing a version")
        if session.get(SqlReleaseVersion, (name, version)) is not None:
            raise MlflowException(
                f"{name} {version} is already released; a released version cannot be changed",
                error_code=RESOURCE_ALREADY_EXISTS,
            )
        latest = _find_latest_version(session, name)
        allowed = build_next_versions(latest.version if latest else None)
        if version not in allowed:
            raise _invalid(f"{name} {version} must be one of {', '.join(allowed)}")
        row = SqlReleaseVersion(
            name=name, version=version, changelog=changelog.strip(), release_time=_now_ms()
        )
        session.add(row)
        session.add_all(
            SqlReleaseFile(name=name, version=version, **{key: record[key] for key in FILE_FIELDS})
            for record in files
        )
        session.flush()
        return {
            **row.to_dict(),
            "files": sorted(
                ({key: record[key] for key in FILE_FIELDS} for record in files),
                key=lambda record: record["path"],
            ),
        }


# ===== Queries =====


def list_releases(store: SqlAlchemyStore) -> list[dict[str, Any]]:
    """Return every release, archived ones included, with its latest version, version count
    and archived flag, ordered by name."""
    with _session(store) as session:
        rows = session.execute(sqlalchemy.select(SqlReleaseVersion)).scalars().all()
        archived = {
            entry.name
            for entry in session.execute(sqlalchemy.select(SqlReleaseEntry)).scalars()
            if entry.archived
        }
        by_name: dict[str, list[SqlReleaseVersion]] = {}
        for row in rows:
            by_name.setdefault(row.name, []).append(row)
        return [
            {
                "name": name,
                "latest": max(versions, key=lambda row: parse_version(row.version)).to_dict(),
                "version_count": len(versions),
                "archived": name in archived,
            }
            for name, versions in sorted(by_name.items())
        ]


def get_release(store: SqlAlchemyStore, name: str) -> Optional[dict[str, Any]]:
    """Return one release's lifecycle row, or ``None`` if it was never archived."""
    with _session(store) as session:
        row = session.get(SqlReleaseEntry, name)
        return row.to_dict() if row is not None else None


def list_release_versions(store: SqlAlchemyStore, name: str) -> list[dict[str, Any]]:
    """Return one release's versions without their files, newest first."""
    with _session(store) as session:
        rows = session.execute(
            sqlalchemy.select(SqlReleaseVersion).where(SqlReleaseVersion.name == name)
        ).scalars()
        return [
            row.to_dict()
            for row in sorted(rows, key=lambda row: parse_version(row.version), reverse=True)
        ]


def get_release_version(
    store: SqlAlchemyStore, name: str, version: str
) -> Optional[dict[str, Any]]:
    """Return one version with its files ordered by path, or ``None`` if it was never released."""
    with _session(store) as session:
        row = session.get(SqlReleaseVersion, (name, version))
        if row is None:
            return None
        files = session.execute(
            sqlalchemy.select(SqlReleaseFile)
            .where(SqlReleaseFile.name == name, SqlReleaseFile.version == version)
            .order_by(SqlReleaseFile.path)
        ).scalars()
        return {**row.to_dict(), "files": [record.to_dict() for record in files]}
