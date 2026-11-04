"""Deeplore extensions to MLflow.

Modules:
- ``dataset_release``: validate, release and archive datasets (git + DVC).
- ``dataset_registry``: datasets, their versions and release jobs in the tracking database.
- ``dataset_api``: dataset REST endpoints and the background release worker.
- ``evaluation_registry``: benchmark evaluations of model files on registered dataset versions.
- ``evaluation_api``: evaluation REST endpoints.
- ``benchmark_api``: per-experiment benchmark comparison built from evaluations.
- ``project_api``: projects, the experiments they own and their server-allocated run numbers.
- ``hardware_api``: live CPU, memory, disk and GPU status of the server's host through nvitop.
- ``netron_api``: the Netron model viewer, served for model artifacts.
- ``artifact_api``: run artifact directories, downloaded as one zip archive.
- ``release_registry``: released versions of on-device file packages and their files.
- ``release_api``: release REST endpoints, the publish pipeline and GitLab source browsing.
- ``monitor_history``: run monitor history.
"""
