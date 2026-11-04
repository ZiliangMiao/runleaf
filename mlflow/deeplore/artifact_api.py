"""Run artifact directories, downloaded as one zip archive.

Stock MLflow downloads run artifacts one file at a time (``get-artifact``) and
offers nothing for a directory. ``GET <prefix>/runs/<run_id>/artifact-zip?path=<dir>``
answers with a zip of every file below ``dir``, under a top-level folder named
after it, so extracting the archive recreates the directory.

The archive is streamed: the file list is read first (a missing or empty
directory answers 404 before any byte is sent), then each file is fetched from
the run's artifact repository into a temporary directory, copied into the
archive and deleted. The browser receives bytes from the first file on, and the
server holds at most one file on disk. Entries are stored uncompressed, since
artifacts are mostly binary and deflating them would make the server's CPU the
bottleneck of a LAN download. Artifact listings carry no file modes, so every
entry is a plain ``0644`` file.

Sections: Artifacts, Archive, Handlers, Routes.

Naming table: ``resolve_*`` locates a run's artifacts, ``list_*`` walks a
listing, ``iter_*`` yields archive bytes, ``build_*`` assembles a header,
``handle_*`` serves a request and ``register_*`` attaches routes.
"""

from __future__ import annotations

import io
import posixpath
import stat
import tempfile
import urllib.parse
import zipfile
from pathlib import Path
from typing import TYPE_CHECKING, Callable, Iterator

from flask import Flask, Response, request

from mlflow.exceptions import MlflowException
from mlflow.protos.databricks_pb2 import INVALID_PARAMETER_VALUE, RESOURCE_DOES_NOT_EXIST

if TYPE_CHECKING:
    from mlflow.entities import FileInfo
    from mlflow.store.artifact.artifact_repo import ArtifactRepository

API_PREFIXES: tuple[str, ...] = ("/api/2.0/deeplore", "/ajax-api/2.0/deeplore")
CHUNK_SIZE = 1024 * 1024
ENTRY_MODE = stat.S_IFREG | 0o644

# ===== Artifacts =====


def resolve_run_artifacts(run_id: str, path: str) -> tuple[ArtifactRepository, str]:
    """Return the repository holding a run's artifacts and the location of ``path`` in it.

    Mirrors stock ``get-artifact``: a run under the server's proxied artifact root
    is read from the served destination, any other through its own artifact URI.

    Args:
        run_id: The run whose artifacts are read.
        path: An artifact path relative to the run's artifact root.

    Returns:
        The artifact repository and the path to pass to it.
    """
    from mlflow.server.handlers import (
        _get_artifact_repo,
        _get_artifact_repo_mlflow_artifacts,
        _get_proxied_run_artifact_destination_path,
        _get_tracking_store,
        _is_servable_proxied_run_artifact_root,
    )

    run = _get_tracking_store().get_run(run_id)
    if _is_servable_proxied_run_artifact_root(run.info.artifact_uri):
        artifact_path = _get_proxied_run_artifact_destination_path(
            proxied_artifact_root=run.info.artifact_uri, relative_path=path
        )
        return _get_artifact_repo_mlflow_artifacts(), artifact_path
    return _get_artifact_repo(run), path


def list_artifact_files(repo: ArtifactRepository, path: str) -> list[FileInfo]:
    """Return every file below ``path``, depth first in listing order.

    Args:
        repo: The repository to list.
        path: A directory path in ``repo``; a file or a missing path lists nothing.

    Returns:
        The files, with paths relative to the repository root.
    """
    files = []
    for info in repo.list_artifacts(path):
        if info.is_dir:
            files.extend(list_artifact_files(repo, info.path))
        else:
            files.append(info)
    return files


# ===== Archive =====


class _ChunkSink(io.RawIOBase):
    """Unseekable target holding what ``zipfile`` writes until the response drains it.

    Being unseekable makes ``zipfile`` close each entry with a data descriptor
    instead of seeking back to patch its header, which a stream cannot do.
    """

    def __init__(self) -> None:
        super().__init__()
        self._chunks: list[bytes] = []

    def writable(self) -> bool:
        return True

    def write(self, data: bytes) -> int:
        self._chunks.append(bytes(data))
        return len(data)

    def drain(self) -> bytes:
        """Return and forget everything written since the last drain."""
        data = b"".join(self._chunks)
        self._chunks.clear()
        return data


def iter_artifact_zip(repo: ArtifactRepository, path: str, files: list[FileInfo]) -> Iterator[bytes]:
    """Yield a zip of ``files`` under a folder named after the directory ``path``.

    Args:
        repo: The repository holding the files.
        path: The directory the files were listed from.
        files: Files below ``path``, as ``list_artifact_files`` returns them.

    Yields:
        Consecutive parts of the archive.
    """
    folder = posixpath.basename(path)
    sink = _ChunkSink()
    with tempfile.TemporaryDirectory() as tmp, zipfile.ZipFile(sink, "w", zipfile.ZIP_STORED) as archive:
        for info in files:
            local = Path(repo.download_artifacts(info.path, dst_path=tmp))
            entry = zipfile.ZipInfo.from_file(
                local, posixpath.join(folder, posixpath.relpath(info.path, path))
            )
            # The temporary copy's mode says nothing about the artifact's.
            entry.external_attr = ENTRY_MODE << 16
            with local.open("rb") as source, archive.open(entry, "w") as target:
                while chunk := source.read(CHUNK_SIZE):
                    target.write(chunk)
                    yield sink.drain()
            local.unlink()
    # Closing the archive wrote its central directory.
    yield sink.drain()


def build_attachment_header(filename: str) -> str:
    """Return a ``Content-Disposition`` value naming ``filename``, whatever its characters."""
    fallback = filename.encode("ascii", "replace").decode("ascii").replace('"', "_")
    return f"attachment; filename=\"{fallback}\"; filename*=UTF-8''{urllib.parse.quote(filename)}"


# ===== Handlers =====


def handle_download_artifact_zip(run_id: str) -> Response:
    """Stream the zip of one run artifact directory, named ``<directory>.zip``."""
    from mlflow.utils.uri import validate_path_is_safe

    path = validate_path_is_safe(request.args.get("path", "")).strip("/")
    if not path:
        raise MlflowException(
            "Pass the artifact directory to download as 'path'.", INVALID_PARAMETER_VALUE
        )
    repo, artifact_path = resolve_run_artifacts(run_id, path)
    files = list_artifact_files(repo, artifact_path)
    if not files:
        raise MlflowException(
            f"Run '{run_id}' has no artifact directory '{path}' holding files.",
            RESOURCE_DOES_NOT_EXIST,
        )

    response = Response(iter_artifact_zip(repo, artifact_path, files), mimetype="application/zip")
    response.headers["Content-Disposition"] = build_attachment_header(
        posixpath.basename(path) + ".zip"
    )
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response


# ===== Routes =====

ROUTES: tuple[tuple[str, Callable[..., Response], str], ...] = (
    ("/runs/<run_id>/artifact-zip", handle_download_artifact_zip, "GET"),
)


def register_artifact_routes(app: Flask) -> None:
    """Attach the artifact routes under both tracking server API prefixes.

    Args:
        app: The MLflow tracking server application.
    """
    from mlflow.server.handlers import _add_static_prefix, catch_mlflow_exception

    for path, handler, method in ROUTES:
        view = catch_mlflow_exception(handler)
        for prefix in API_PREFIXES:
            app.add_url_rule(
                _add_static_prefix(prefix + path),
                handler.__name__,
                view,
                methods=[method],
            )
