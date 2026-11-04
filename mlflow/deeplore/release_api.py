"""REST endpoints for releases: immutable, versioned file packages for embedded devices.

Endpoints, served under both ``/api/2.0/deeplore`` and ``/ajax-api/2.0/deeplore``:

    GET  /releases?include_archived=                     releases and their latest versions
    GET  /releases/<name>/versions                       versions of one release + next candidates
    GET  /releases/<name>/versions/<version>             one version, its files and its manifest
    GET  /releases/<name>/versions/<version>/file?path=  one file or the manifest, for preview
    POST /releases/<name>/versions                       publish a new version
    POST /releases/<name>/archive                        archive a release, keeping its versions
    POST /releases/<name>/unarchive                      undo an archive
    GET  /gitlab/repos                                   repositories the release account can read
    GET  /gitlab/commits?repo=                           recent commits of the default branch
    GET  /gitlab/tree?repo=&commit=&dir=                 one directory of a commit

Files come only from MLflow run artifacts, named by ``<run artifact URI>/<path>``,
or from GitLab permalinks ``<gitlab>/<repo>/-/blob/<commit>/<path>`` (``tree`` for
a directory), so every file traces back to its source. Choosing MLflow sources
goes through MLflow's own endpoints.

A version is copied, not linked, under ``releases/`` of the server's default
artifact root: ``releases/<name>/<version>/<path>`` holds each file plus the
generated ``manifest.json``, and ``releases/<name>/<name>-<version>.zip`` the
whole version directory, extracting to ``<name>/<version>/...``. With an HTTP
artifact root, both download straight from the artifact server without login.
The manifest's bytes are a pure function of the registered file rows
(``build_manifest``), so a version's listing describes the stored manifest
without reading it; changing its format would misdescribe published versions.

Archiving, like archiving a dataset, hides a release from the default listing
and stops new versions; its versions, files and download URLs stay as they are.

Publishing runs inside the request: validate, fetch the new files and the ones
kept from the latest version, merge, upload, then register the version with
all its files in one transaction; the version exists once that commits. A
per-release file lock keeps the server workers on this host from publishing
the same release at once, which would interleave their uploads.

Server environment:

    DEEPLORE_GITLAB_URL     GitLab base URL, e.g. https://gitlab.deeplore.cc
    DEEPLORE_GITLAB_TOKEN   personal access token (read_api) of the release account;
                            used only by the server, never sent to the browser

Sections:
- Config: store, GitLab settings, release storage and its URLs.
- Paths: package path validation and file/directory conflicts.
- MLflow sources: run artifacts named by their artifact URL.
- GitLab sources: API requests, permalinks and repository files.
- Publish: lock, fetch, manifest, archive, upload and registration.
- Handlers: one function per endpoint.
- Routes: registration on the Flask app.

Verb paradigm: ``find_*`` resolves configuration or expands a source into
files, ``parse_*`` splits a source URL, ``build_*`` shapes a value,
``request_*`` calls GitLab, ``download_*`` writes one local file, ``upload_*``
writes the artifact store, ``publish_*`` runs the pipeline, ``handle_*``
answers one endpoint and ``register_*`` attaches routes.
"""

from __future__ import annotations

import fcntl
import hashlib
import json
import os
import posixpath
import re
import shutil
import tempfile
import urllib.parse
import zipfile
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from dataclasses import dataclass
from functools import partial
from pathlib import Path
from typing import TYPE_CHECKING, Any, Callable, Iterator, Optional

import requests
from flask import Flask, Response, jsonify, request, send_file

from mlflow.deeplore import release_registry as registry
from mlflow.deeplore.artifact_api import list_artifact_files, resolve_run_artifacts
from mlflow.deeplore.dataset_release import build_md5
from mlflow.exceptions import MlflowException
from mlflow.protos.databricks_pb2 import (
    FEATURE_DISABLED,
    INVALID_PARAMETER_VALUE,
    INVALID_STATE,
    RESOURCE_DOES_NOT_EXIST,
    TEMPORARILY_UNAVAILABLE,
)

if TYPE_CHECKING:
    from mlflow.store.artifact.artifact_repo import ArtifactRepository
    from mlflow.store.tracking.sqlalchemy_store import SqlAlchemyStore

# ===== Config: store, GitLab settings, release storage and its URLs =====

API_PREFIXES: tuple[str, ...] = ("/api/2.0/deeplore", "/ajax-api/2.0/deeplore")
GITLAB_URL_ENV_VAR = "DEEPLORE_GITLAB_URL"
GITLAB_TOKEN_ENV_VAR = "DEEPLORE_GITLAB_TOKEN"
RELEASES_DIR = "releases"
MANIFEST_FILE = "manifest.json"
# A release exists once released, so it is never "unreleased" like a dataset can be.
STATUS_RELEASED = "released"
STATUS_ARCHIVED = "archived"
CHUNK_SIZE = 1024 * 1024
TRANSFER_WORKERS = 8
GITLAB_TIMEOUT_S = 60
GITLAB_PAGE_SIZE = 100
GITLAB_COMMIT_LIMIT = 50
# GitLab's Reporter role; a Guest reads code only of internal and public repositories.
GITLAB_REPORTER_ACCESS = 20


def _invalid(message: str) -> MlflowException:
    return MlflowException(message, error_code=INVALID_PARAMETER_VALUE)


def _get_store() -> SqlAlchemyStore:
    """Return the tracking server's SQL store.

    Raises:
        MlflowException: If the server runs on a non-SQL backend store.
    """
    from mlflow.server.handlers import _get_tracking_store

    store = _get_tracking_store()
    if not hasattr(store, "ManagedSessionMaker"):
        raise MlflowException("releases need a SQL backend store", error_code=FEATURE_DISABLED)
    return store


def find_gitlab() -> tuple[str, str]:
    """Return the GitLab base URL and the release account's token.

    Raises:
        MlflowException: If either environment variable is unset.
    """
    url = os.environ.get(GITLAB_URL_ENV_VAR, "").strip().rstrip("/")
    token = os.environ.get(GITLAB_TOKEN_ENV_VAR, "").strip()
    if not url or not token:
        raise MlflowException(
            f"GitLab sources need {GITLAB_URL_ENV_VAR} and {GITLAB_TOKEN_ENV_VAR} on the MLflow "
            "server",
            error_code=FEATURE_DISABLED,
        )
    return url, token


def _find_artifact_root() -> str:
    from mlflow.server import ARTIFACT_ROOT_ENV_VAR

    root = os.environ.get(ARTIFACT_ROOT_ENV_VAR, "").rstrip("/")
    if not root:
        raise MlflowException(
            "releases need the server's --default-artifact-root", error_code=FEATURE_DISABLED
        )
    return root


def find_release_storage() -> tuple[ArtifactRepository, str]:
    """Return the repository holding releases and the location of ``releases/`` in it.

    Mirrors how run artifacts are reached: a proxied root is written through the
    server's artifact destination, any other root through its own repository.

    Raises:
        MlflowException: If the server has no default artifact root.
    """
    from mlflow.server.handlers import (
        _get_artifact_repo_mlflow_artifacts,
        _get_proxied_run_artifact_destination_path,
        _is_servable_proxied_run_artifact_root,
    )
    from mlflow.store.artifact.artifact_repository_registry import get_artifact_repository

    location = f"{_find_artifact_root()}/{RELEASES_DIR}"
    if _is_servable_proxied_run_artifact_root(location):
        return (
            _get_artifact_repo_mlflow_artifacts(),
            _get_proxied_run_artifact_destination_path(proxied_artifact_root=location),
        )
    return get_artifact_repository(location), ""


def build_release_url(*parts: str) -> Optional[str]:
    """Return the login-free download URL of a stored release file.

    Args:
        parts: Path parts below ``releases/``, e.g. ``(name, version, path)``.

    Returns:
        The URL on the artifact server, or ``None`` when the artifact root is
        neither HTTP nor served by this server.
    """
    root = _find_artifact_root()
    parsed = urllib.parse.urlparse(root)
    if parsed.scheme == "mlflow-artifacts":
        root = f"{request.host_url}api/2.0/mlflow-artifacts/artifacts{parsed.path.rstrip('/')}"
    elif parsed.scheme not in ("http", "https"):
        return None
    return "/".join([root, RELEASES_DIR, *(urllib.parse.quote(part) for part in parts)])


# ===== Paths: package path validation and file/directory conflicts =====


def build_package_path(path: Any) -> str:
    """Return a package path in canonical form, without a trailing slash.

    Raises:
        MlflowException: If the path is not relative, holds an empty, ``.`` or
            ``..`` part or a backslash, or is the generated ``manifest.json``.
    """
    if not isinstance(path, str) or not path.strip():
        raise _invalid("every file needs a path")
    text = path.strip().rstrip("/")
    if text.startswith("/") or "\\" in text or {"", ".", ".."} & set(text.split("/")):
        raise _invalid(f"path {path!r} must be relative, without '.', '..' or empty parts")
    if text == MANIFEST_FILE:
        raise _invalid(f"path {MANIFEST_FILE} is reserved for the generated manifest")
    return text


def find_path_conflicts(paths: set[str]) -> list[str]:
    """Return the file paths that are also the directory of another file, sorted."""
    directories = {
        "/".join(parts[:end])
        for parts in (path.split("/") for path in paths)
        for end in range(1, len(parts))
    }
    return sorted(paths & directories)


# ===== MLflow sources: run artifacts named by their artifact URL =====

MLFLOW_SOURCE_PATTERN = re.compile(r"/(?P<run_id>[0-9a-f]{32})/artifacts/(?P<path>.+)$")


@dataclass(frozen=True)
class SourceFile:
    """One file to fetch into a version.

    Owns where the file lands in the package, the source URL recorded for it
    and how to fetch its bytes. It does not own the digest, which is computed
    from the fetched bytes.
    """

    path: str
    source: str
    download: Callable[[Path], None]


def download_artifact(repo: ArtifactRepository, artifact_path: str, target: Path) -> None:
    """Write one artifact file to ``target``."""
    with tempfile.TemporaryDirectory() as scratch:
        shutil.move(repo.download_artifacts(artifact_path, dst_path=scratch), target)


def find_mlflow_files(path: str, source: str) -> list[SourceFile]:
    """Expand an MLflow run artifact URL into the files it names.

    Args:
        path: Package path of the file, or of the directory its files go under.
        source: ``<run artifact URI>/<artifact path>`` of a file or directory.

    Returns:
        One file, or every file below the directory with its own artifact URL.

    Raises:
        MlflowException: If the run is unknown, the URL is outside the run's
            artifact root, or it names nothing.
    """
    from mlflow.server.handlers import _get_tracking_store
    from mlflow.utils.uri import validate_path_is_safe

    run = _get_tracking_store().get_run(MLFLOW_SOURCE_PATTERN.search(source).group("run_id"))
    base = run.info.artifact_uri.rstrip("/")
    if not source.startswith(f"{base}/"):
        raise _invalid(
            f"source {source!r} is not under the artifact root {base!r} of run {run.info.run_id}"
        )
    artifact_path = validate_path_is_safe(source[len(base) + 1 :].strip("/"))
    repo, location = resolve_run_artifacts(run.info.run_id, artifact_path)

    files = list_artifact_files(repo, location)
    if files:
        relatives = [posixpath.relpath(info.path, location) for info in files]
        return [
            SourceFile(
                f"{path}/{relative}",
                f"{base}/{artifact_path}/{relative}",
                partial(download_artifact, repo, info.path),
            )
            for info, relative in zip(files, relatives)
        ]
    siblings = repo.list_artifacts(posixpath.dirname(location) or None)
    if any(info.path == location and not info.is_dir for info in siblings):
        return [
            SourceFile(path, f"{base}/{artifact_path}", partial(download_artifact, repo, location))
        ]
    raise MlflowException(
        f"source {source!r} names no file or directory of run {run.info.run_id}",
        error_code=RESOURCE_DOES_NOT_EXIST,
    )


# ===== GitLab sources: API requests, permalinks and repository files =====

COMMIT_PATTERN = re.compile(r"[0-9a-f]{40}")


def request_gitlab(
    endpoint: str,
    params: Optional[dict[str, Any]] = None,
    method: str = "GET",
    stream: bool = False,
) -> requests.Response:
    """Call the GitLab REST API as the release account.

    Args:
        endpoint: Path below ``/api/v4``.
        params: Query parameters.
        method: HTTP method.
        stream: Whether to leave the body unread for streaming.

    Returns:
        The successful response.

    Raises:
        MlflowException: ``RESOURCE_DOES_NOT_EXIST`` for a 404, which is also
            how GitLab hides what the account cannot read;
            ``TEMPORARILY_UNAVAILABLE`` for any other failure.
    """
    url, token = find_gitlab()
    try:
        response = requests.request(
            method,
            f"{url}/api/v4{endpoint}",
            params=params,
            headers={"PRIVATE-TOKEN": token},
            timeout=GITLAB_TIMEOUT_S,
            stream=stream,
        )
    except requests.RequestException as error:
        raise MlflowException(
            f"GitLab is unreachable: {error}", error_code=TEMPORARILY_UNAVAILABLE
        ) from error
    if response.status_code == 404:
        raise MlflowException(
            f"GitLab has no {endpoint} readable by the release account",
            error_code=RESOURCE_DOES_NOT_EXIST,
        )
    if not response.ok:
        raise MlflowException(
            f"GitLab answered {response.status_code} for {endpoint}: {response.text[:300]}",
            error_code=TEMPORARILY_UNAVAILABLE,
        )
    return response


def request_gitlab_pages(endpoint: str, params: dict[str, Any]) -> list[dict[str, Any]]:
    """Return every item of a paginated GitLab listing."""
    items: list[dict[str, Any]] = []
    page = "1"
    while page:
        response = request_gitlab(endpoint, {**params, "per_page": GITLAB_PAGE_SIZE, "page": page})
        items.extend(response.json())
        page = response.headers.get("X-Next-Page", "")
    return items


def _gitlab_project(repo: str) -> str:
    return f"/projects/{urllib.parse.quote(repo, safe='')}"


def request_gitlab_tree(
    repo: str, commit: str, directory: str, recursive: bool
) -> list[dict[str, Any]]:
    """Return the entries of one directory of a commit; ``""`` is the repository root."""
    params = {"ref": commit, "recursive": "true" if recursive else "false"}
    if directory:
        params["path"] = directory
    return request_gitlab_pages(f"{_gitlab_project(repo)}/repository/tree", params)


def build_gitlab_source(repo: str, commit: str, path: str, is_dir: bool = False) -> str:
    """Return the permalink of a file (``blob``) or directory (``tree``) at a full commit hash."""
    url, _ = find_gitlab()
    return f"{url}/{repo}/-/{'tree' if is_dir else 'blob'}/{commit}/{path}"


def parse_gitlab_source(source: str) -> tuple[str, str, str, str]:
    """Split a GitLab permalink into repository, kind (``blob`` or ``tree``), commit and path.

    Raises:
        MlflowException: If the URL is not a permalink at a 40-character commit hash.
    """
    url, _ = find_gitlab()
    repo, _, rest = source[len(url) + 1 :].partition("/-/")
    kind, _, rest = rest.partition("/")
    commit, _, path = rest.partition("/")
    path = path.strip("/")
    if not repo or kind not in ("blob", "tree") or not COMMIT_PATTERN.fullmatch(commit) or not path:
        raise _invalid(
            f"source {source!r} is not a GitLab permalink "
            "<repo>/-/blob/<40-character commit>/<path>, or /-/tree/ for a directory"
        )
    return repo, kind, commit, path


def download_gitlab_file(repo: str, commit: str, file_path: str, target: Path) -> None:
    """Write one repository file at a commit to ``target``, resolving Git LFS pointers."""
    response = request_gitlab(
        f"{_gitlab_project(repo)}/repository/files/{urllib.parse.quote(file_path, safe='')}/raw",
        {"ref": commit, "lfs": "true"},
        stream=True,
    )
    with response, target.open("wb") as handle:
        for chunk in response.iter_content(CHUNK_SIZE):
            handle.write(chunk)


def find_gitlab_files(path: str, source: str) -> list[SourceFile]:
    """Expand a GitLab permalink into the files it names.

    Args:
        path: Package path of the file, or of the directory its files go under.
        source: ``/-/blob/`` permalink of a file or ``/-/tree/`` of a directory.

    Returns:
        One file, or every file below the directory with its own permalink.

    Raises:
        MlflowException: If the URL is malformed or names nothing the release
            account can read.
    """
    repo, kind, commit, source_path = parse_gitlab_source(source)
    try:
        if kind == "tree":
            targets = {
                entry["path"]: f"{path}/{posixpath.relpath(entry['path'], source_path)}"
                for entry in request_gitlab_tree(repo, commit, source_path, recursive=True)
                if entry["type"] == "blob"
            }
        else:
            request_gitlab(
                f"{_gitlab_project(repo)}/repository/files/"
                f"{urllib.parse.quote(source_path, safe='')}",
                {"ref": commit},
                method="HEAD",
            )
            targets = {source_path: path}
    except MlflowException as error:
        if error.error_code != "RESOURCE_DOES_NOT_EXIST":
            raise
        raise MlflowException(
            f"source {source!r} names no {'directory' if kind == 'tree' else 'file'} the "
            "release account can read",
            error_code=RESOURCE_DOES_NOT_EXIST,
        ) from error
    if not targets:
        raise MlflowException(
            f"source {source!r} names a directory without files", error_code=RESOURCE_DOES_NOT_EXIST
        )
    return [
        SourceFile(
            target,
            build_gitlab_source(repo, commit, blob),
            partial(download_gitlab_file, repo, commit, blob),
        )
        for blob, target in targets.items()
    ]


# ===== Publish: lock, fetch, manifest, archive, upload and registration =====


def find_source_files(path: str, source: str) -> list[SourceFile]:
    """Expand one requested source into the files it names, by its origin.

    Raises:
        MlflowException: If the source is neither a GitLab permalink nor an
            MLflow run artifact URL, or names nothing.
    """
    gitlab_url = os.environ.get(GITLAB_URL_ENV_VAR, "").strip().rstrip("/")
    if gitlab_url and source.startswith(f"{gitlab_url}/"):
        return find_gitlab_files(path, source)
    if MLFLOW_SOURCE_PATTERN.search(source):
        return find_mlflow_files(path, source)
    raise _invalid(
        f"source {source!r} is neither an MLflow run artifact URL nor a permalink on "
        f"{gitlab_url or 'GitLab'}"
    )


@contextmanager
def _lock_release(name: str) -> Iterator[None]:
    """Hold one release's publish lock, shared by every server worker on this host."""
    lock_dir = Path(tempfile.gettempdir()) / "deeplore-release-locks"
    lock_dir.mkdir(exist_ok=True)
    with (lock_dir / f"{name}.lock").open("a") as handle:
        try:
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as error:
            raise _invalid(
                f"another version of {name} is being published; retry once it finishes"
            ) from error
        yield


def _fetch_file(stage: Path, path: str, download: Callable[[Path], None]) -> dict[str, Any]:
    target = stage / path
    target.parent.mkdir(parents=True, exist_ok=True)
    download(target)
    return {"path": path, "md5": build_md5(target), "size": target.stat().st_size}


def build_manifest(name: str, version: str, files: list[dict[str, Any]]) -> bytes:
    """Return the bytes of a version's ``manifest.json``.

    Args:
        name: Release name.
        version: Release version.
        files: ``path``, ``md5``, ``size`` and ``source`` of every file, in any order.

    Returns:
        Two-space indented JSON listing the files by path, with a final newline.
    """
    manifest = {
        "name": name,
        "version": version,
        "files": [
            {key: file[key] for key in registry.FILE_FIELDS}
            for file in sorted(files, key=lambda file: file["path"])
        ],
    }
    return (json.dumps(manifest, indent=2) + "\n").encode("utf-8")


def build_archive(stage: Path, name: str, version: str, target: Path) -> None:
    """Zip the staged version directory so that it extracts to ``<name>/<version>/...``."""
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as archive:
        for local in sorted(stage.rglob("*")):
            if local.is_file():
                archive.write(local, f"{name}/{version}/{local.relative_to(stage).as_posix()}")


def upload_version(
    repo: ArtifactRepository, location: str, name: str, version: str, stage: Path, archive: Path
) -> None:
    """Replace whatever a failed attempt left of the version, then upload its files and archive."""
    version_location = posixpath.join(location, name, version)
    if repo.list_artifacts(version_location):
        repo.delete_artifacts(version_location)
    # A file at the package root has no parent part: dirname, not a "." join.
    uploads = [
        (str(local), posixpath.dirname(f"{version_location}/{local.relative_to(stage).as_posix()}"))
        for local in sorted(stage.rglob("*"))
        if local.is_file()
    ]
    with ThreadPoolExecutor(TRANSFER_WORKERS) as pool:
        list(pool.map(lambda upload: repo.log_artifact(*upload), uploads))
    repo.log_artifact(str(archive), posixpath.join(location, name))


def publish_release_version(
    store: SqlAlchemyStore,
    name: str,
    version: str,
    changelog: str,
    sources: list[dict[str, Any]],
    deletions: list[str],
) -> dict[str, Any]:
    """Validate, fetch, merge, upload and register one new version.

    Args:
        store: The tracking server's SQL store.
        name: Release name.
        version: One of the two versions that may follow the latest; ``v1.0`` first.
        changelog: Non-empty change description.
        sources: ``{"path", "source"}`` of each new or updated file or directory.
        deletions: Paths of the latest version's files to drop.

    Returns:
        The registered version with its files.

    Raises:
        MlflowException: If validation fails, in which case nothing is
            written, or a transfer fails, in which case nothing is registered.
    """
    if not isinstance(name, str) or registry.NAME_PATTERN.fullmatch(name) is None:
        raise _invalid("release name must hold only lowercase letters, digits and single hyphens")
    if not isinstance(changelog, str) or not changelog.strip():
        raise _invalid("changelog is required")
    if not isinstance(sources, list) or not all(isinstance(item, dict) for item in sources):
        raise _invalid("files must be a list of {path, source}")
    if not isinstance(deletions, list) or not all(isinstance(path, str) for path in deletions):
        raise _invalid("deletions must be a list of paths")

    with _lock_release(name), tempfile.TemporaryDirectory() as scratch:
        # Validate against the latest version, read under the lock.
        entry = registry.get_release(store, name)
        if entry and entry["archived"]:
            raise _invalid(f"release {name!r} is archived; unarchive it before releasing a version")
        versions = registry.list_release_versions(store, name)
        latest = versions[0]["version"] if versions else None
        allowed = registry.build_next_versions(latest)
        if version not in allowed:
            raise _invalid(f"version of {name} must be one of {', '.join(allowed)}")
        latest_record = registry.get_release_version(store, name, latest) if latest else None
        previous = {record["path"]: record for record in (latest_record or {}).get("files", [])}
        unknown = sorted(set(deletions) - previous.keys())
        if unknown:
            raise _invalid(f"deleted file(s) are not in {name} {latest}: {', '.join(unknown)}")
        incoming: dict[str, SourceFile] = {}
        for item in sources:
            path = build_package_path(item.get("path"))
            source = item.get("source")
            if not isinstance(source, str) or not source.strip():
                raise _invalid(f"file {path} needs a source")
            for file in find_source_files(path, source.strip()):
                file_path = build_package_path(file.path)
                if file_path in incoming:
                    raise _invalid(f"path {file_path} is given more than once")
                incoming[file_path] = file
        retained = {
            path: record
            for path, record in previous.items()
            if path not in deletions and path not in incoming
        }
        conflicts = find_path_conflicts(set(retained) | set(incoming))
        if conflicts:
            raise _invalid(f"path(s) name both a file and a directory: {', '.join(conflicts)}")
        if not retained and not incoming:
            raise _invalid("a release version needs at least one file")

        # Fetch the new files from their sources and the retained ones from the latest version.
        repo, location = find_release_storage()
        stage = Path(scratch) / "stage"
        fetches = [(path, file.download) for path, file in incoming.items()] + [
            (path, partial(download_artifact, repo, posixpath.join(location, name, latest, path)))
            for path in retained
        ]
        with ThreadPoolExecutor(TRANSFER_WORKERS) as pool:
            fetched = list(pool.map(lambda fetch: _fetch_file(stage, *fetch), fetches))
        records = []
        for record in fetched:
            kept = retained.get(record["path"])
            if kept is not None and kept["md5"] != record["md5"]:
                raise MlflowException(
                    f"stored {name} {latest} {record['path']} no longer matches its md5; the "
                    "release storage was changed outside MLflow",
                    error_code=INVALID_STATE,
                )
            records.append(kept or {**record, "source": incoming[record["path"]].source})

        # Merge into the manifest and the archive.
        (stage / MANIFEST_FILE).write_bytes(build_manifest(name, version, records))
        archive = Path(scratch) / f"{name}-{version}.zip"
        build_archive(stage, name, version, archive)

        # Upload, then register: the version exists once its rows commit.
        upload_version(repo, location, name, version, stage, archive)
        return registry.register_release_version(store, name, version, changelog, records)


# ===== Handlers: one function per endpoint =====


def _get_body() -> dict[str, Any]:
    body = request.get_json(force=True, silent=True)
    if body is None:
        return {}
    if not isinstance(body, dict):
        raise _invalid("request body must be a JSON object")
    return body


def _get_query(key: str) -> str:
    value = request.args.get(key, "").strip()
    if not value:
        raise _invalid(f"query parameter {key!r} is required")
    return value


def _require_version(store: SqlAlchemyStore, name: str, version: str) -> dict[str, Any]:
    record = registry.get_release_version(store, name, version)
    if record is None:
        raise MlflowException(
            f"release {name} has no version {version}", error_code=RESOURCE_DOES_NOT_EXIST
        )
    return record


def build_version_response(record: dict[str, Any]) -> dict[str, Any]:
    """Add download URLs to a version record; one listing its files also gets its manifest.

    Args:
        record: A version row, with its ``files`` when they were read.

    Returns:
        The record with ``download_url`` (the zip) and, with files, each
        file's ``url`` and ``manifest``: the path, md5, size and URL of the
        version's ``manifest.json``.
    """
    name, version = record["name"], record["version"]
    response = {**record, "download_url": build_release_url(name, f"{name}-{version}.zip")}
    if "files" in record:
        response["files"] = [
            {**file, "url": build_release_url(name, version, file["path"])}
            for file in record["files"]
        ]
        manifest = build_manifest(name, version, record["files"])
        response["manifest"] = {
            "path": MANIFEST_FILE,
            "md5": hashlib.md5(manifest, usedforsecurity=False).hexdigest(),
            "size": len(manifest),
            "url": build_release_url(name, version, MANIFEST_FILE),
        }
    return response


def handle_list_releases() -> Response:
    """List releases with their latest version, status and storage location.

    Archived releases are listed only with ``?include_archived=true``.
    """
    include_archived = request.args.get("include_archived", "").lower() == "true"
    return jsonify(
        {
            "releases": [
                {
                    **release,
                    "status": STATUS_ARCHIVED if release["archived"] else STATUS_RELEASED,
                    "storage_url": build_release_url(release["name"]),
                    "latest": build_version_response(release["latest"]),
                }
                for release in registry.list_releases(_get_store())
                if include_archived or not release["archived"]
            ]
        }
    )


def handle_list_release_versions(name: str) -> Response:
    """List one release's versions, newest first, and the versions that may follow."""
    if registry.NAME_PATTERN.fullmatch(name) is None:
        raise _invalid("release name must hold only lowercase letters, digits and single hyphens")
    store = _get_store()
    versions = registry.list_release_versions(store, name)
    entry = registry.get_release(store, name)
    return jsonify(
        {
            "name": name,
            "archived": bool(entry and entry["archived"]),
            "versions": [build_version_response(version) for version in versions],
            "next_versions": registry.build_next_versions(
                versions[0]["version"] if versions else None
            ),
        }
    )


def handle_archive_release(name: str) -> Response:
    """Archive a release: hide it and stop new versions, keeping every version and file."""
    return jsonify({"release": registry.update_release_archived(_get_store(), name, True)})


def handle_unarchive_release(name: str) -> Response:
    """Undo an archive: list the release again and allow new versions."""
    return jsonify({"release": registry.update_release_archived(_get_store(), name, False)})


def handle_get_release_version(name: str, version: str) -> Response:
    """Return one version with its complete file list."""
    record = _require_version(_get_store(), name, version)
    return jsonify({"version": build_version_response(record)})


def handle_get_release_file(name: str, version: str) -> Response:
    """Send one listed file or the manifest of a version as an attachment, like ``get-artifact``."""
    from mlflow.server.handlers import _response_with_file_attachment_headers

    path = request.args.get("path", "")
    record = _require_version(_get_store(), name, version)
    if path != MANIFEST_FILE and path not in {file["path"] for file in record["files"]}:
        raise MlflowException(
            f"{name} {version} has no file {path!r}", error_code=RESOURCE_DOES_NOT_EXIST
        )
    repo, location = find_release_storage()
    filename = posixpath.basename(path)
    # The open handle outlives the removed scratch copy; a passthrough response runs no close hook.
    with tempfile.TemporaryDirectory() as scratch:
        local = Path(scratch) / filename
        download_artifact(repo, posixpath.join(location, name, version, path), local)
        handle = local.open("rb")
    response = send_file(handle, as_attachment=True, download_name=filename)
    return _response_with_file_attachment_headers(filename, response)


def handle_publish_release_version(name: str) -> Response:
    """Publish a version from ``{"version", "changelog", "files", "deletions"}``.

    ``files`` lists ``{"path", "source"}`` of each new or updated file or directory;
    ``deletions`` lists paths of the latest version to drop.
    """
    body = _get_body()
    record = publish_release_version(
        _get_store(),
        name,
        str(body.get("version") or "").strip(),
        body.get("changelog"),
        body.get("files") or [],
        body.get("deletions") or [],
    )
    return jsonify({"version": build_version_response(record)})


def _is_gitlab_readable(project: dict[str, Any]) -> bool:
    permissions = project.get("permissions") or {}
    access = max(
        (permissions.get(kind) or {}).get("access_level") or 0
        for kind in ("project_access", "group_access")
    )
    return (
        not project.get("empty_repo")
        and project.get("repository_access_level") != "disabled"
        and (project.get("visibility") != "private" or access >= GITLAB_REPORTER_ACCESS)
    )


def handle_list_gitlab_repos() -> Response:
    """List the repositories whose code the release account can read, by path."""
    projects = request_gitlab_pages(
        "/projects", {"membership": "true", "archived": "false", "order_by": "path", "sort": "asc"}
    )
    return jsonify(
        {
            "repos": [
                {
                    "path": project["path_with_namespace"],
                    "name": project["name_with_namespace"],
                    "default_branch": project.get("default_branch"),
                    "web_url": project.get("web_url"),
                }
                for project in projects
                if _is_gitlab_readable(project)
            ]
        }
    )


def handle_list_gitlab_commits() -> Response:
    """List the latest commits of a repository's default branch, newest first."""
    repo = _get_query("repo")
    branch = request_gitlab(_gitlab_project(repo)).json().get("default_branch")
    if not branch:
        raise _invalid(f"repository {repo} has no default branch")
    commits = request_gitlab(
        f"{_gitlab_project(repo)}/repository/commits",
        {"ref_name": branch, "per_page": GITLAB_COMMIT_LIMIT},
    ).json()
    fields = ("id", "short_id", "title", "author_name", "committed_date")
    return jsonify(
        {
            "repo": repo,
            "default_branch": branch,
            "commits": [{key: commit.get(key) for key in fields} for commit in commits],
        }
    )


def handle_list_gitlab_tree() -> Response:
    """List one directory of a commit, directories first, each entry with its permalink."""
    repo = _get_query("repo")
    commit = _get_query("commit")
    if not COMMIT_PATTERN.fullmatch(commit):
        raise _invalid("commit must be a full 40-character hash")
    directory = request.args.get("dir", "").strip().strip("/")
    entries = [
        entry
        for entry in request_gitlab_tree(repo, commit, directory, recursive=False)
        if entry["type"] in ("tree", "blob")
    ]
    entries.sort(key=lambda entry: (entry["type"] != "tree", entry["name"]))
    return jsonify(
        {
            "entries": [
                {
                    "name": entry["name"],
                    "path": entry["path"],
                    "is_dir": entry["type"] == "tree",
                    "source": build_gitlab_source(
                        repo, commit, entry["path"], entry["type"] == "tree"
                    ),
                }
                for entry in entries
            ]
        }
    )


# ===== Routes: registration on the Flask app =====

ROUTES: tuple[tuple[str, Callable[..., Response], str], ...] = (
    ("/releases", handle_list_releases, "GET"),
    ("/releases/<name>/versions", handle_list_release_versions, "GET"),
    ("/releases/<name>/versions", handle_publish_release_version, "POST"),
    ("/releases/<name>/versions/<version>", handle_get_release_version, "GET"),
    ("/releases/<name>/versions/<version>/file", handle_get_release_file, "GET"),
    ("/releases/<name>/archive", handle_archive_release, "POST"),
    ("/releases/<name>/unarchive", handle_unarchive_release, "POST"),
    ("/gitlab/repos", handle_list_gitlab_repos, "GET"),
    ("/gitlab/commits", handle_list_gitlab_commits, "GET"),
    ("/gitlab/tree", handle_list_gitlab_tree, "GET"),
)


def register_release_routes(app: Flask) -> None:
    """Attach the release and GitLab endpoints to the tracking server's Flask app.

    Args:
        app: The MLflow server application.
    """
    from mlflow.server.handlers import _add_static_prefix, catch_mlflow_exception

    for path, handler, method in ROUTES:
        view = catch_mlflow_exception(handler)
        for prefix in API_PREFIXES:
            app.add_url_rule(
                _add_static_prefix(prefix + path), handler.__name__, view, methods=[method]
            )
