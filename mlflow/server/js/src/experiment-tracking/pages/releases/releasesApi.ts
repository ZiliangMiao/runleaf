/**
 * Release API: response types, then requests to the Deeplore release and GitLab endpoints, then the MLflow
 * endpoints that choose run artifacts as sources.
 * Naming: fetch* reads the tracking server; publish* creates a release version; archive* and unarchive*
 * change its lifecycle; get* derives a value in memory.
 */
import { getJson, postJson } from '../../../common/utils/FetchUtils';

// ===== Response types =====

// Same rule as the server: lowercase letters and digits, joined by single hyphens.
export const RELEASE_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
// The server generates this file at the package root.
export const MANIFEST_FILE = 'manifest.json';

export interface ReleaseFile {
  path: string;
  md5: string;
  size: number;
  // MLflow artifact URL or GitLab permalink the file was fetched from; for tracing, not for downloading.
  source: string;
  // Login-free download URL of the stored copy; null when the artifact root is not HTTP.
  url: string | null;
}

/** A version's generated manifest.json, which lists every file with its path, md5, size and source. */
export type ReleaseManifest = Omit<ReleaseFile, 'source'>;

export interface ReleaseVersion {
  name: string;
  version: string;
  changelog: string;
  release_time: number;
  // The version's zip archive, extracting to <name>/<version>/...
  download_url: string | null;
  // Present when the version was read with its files.
  files?: ReleaseFile[];
  manifest?: ReleaseManifest;
}

export interface ReleaseSummary {
  name: string;
  // A release exists once released, so it is released or archived, never unreleased.
  status: 'released' | 'archived';
  // Where its versions are stored on the artifact server; null when the artifact root is not HTTP.
  storage_url: string | null;
  latest: ReleaseVersion;
  version_count: number;
}

export interface ReleaseVersionListing {
  name: string;
  archived: boolean;
  versions: ReleaseVersion[];
  // The only versions a new release may take: the next minor, then the next major; v1.0 for a new release.
  next_versions: string[];
}

/** One entry of a source tree: an MLflow run artifact or a GitLab repository path at one commit. */
export interface SourceEntry {
  name: string;
  path: string;
  isDir: boolean;
  source: string;
}

export interface GitlabRepo {
  path: string;
  name: string;
  default_branch: string | null;
  web_url: string | null;
}

export interface GitlabCommit {
  id: string;
  short_id: string;
  title: string;
  author_name: string;
  committed_date: string;
}

export interface SourceRun {
  runId: string;
  runNum: string | null;
  runName: string;
  experimentName: string;
  artifactUri: string;
}

const SIZE_UNITS = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];

/** Read a byte count as a short binary-unit label, e.g. 12.3 MiB. */
export const getSizeLabel = (size: number) => {
  const exponent = size > 0 ? Math.min(Math.floor(Math.log2(size) / 10), SIZE_UNITS.length - 1) : 0;
  return exponent === 0 ? `${size} B` : `${(size / 1024 ** exponent).toFixed(1)} ${SIZE_UNITS[exponent]}`;
};

// ===== Deeplore requests =====

const API = 'ajax-api/2.0/deeplore';

// FetchUtils resolves to unknown; these endpoints answer the shapes declared above.
const getDeeploreJson = <T>(path: string, data?: Record<string, string>) =>
  getJson({ relativeUrl: `${API}${path}`, data }) as Promise<T>;

const releasePath = (name: string) => `/releases/${encodeURIComponent(name)}`;

/** Every release, archived ones included; the page hides those unless asked. */
export const fetchReleases = () =>
  getDeeploreJson<{ releases: ReleaseSummary[] }>('/releases', { include_archived: 'true' }).then(
    (response) => response.releases,
  );

export const archiveRelease = (name: string) =>
  postJson({ relativeUrl: `${API}${releasePath(name)}/archive`, data: {} }) as Promise<unknown>;

export const unarchiveRelease = (name: string) =>
  postJson({ relativeUrl: `${API}${releasePath(name)}/unarchive`, data: {} }) as Promise<unknown>;

export const fetchReleaseVersions = (name: string) =>
  getDeeploreJson<ReleaseVersionListing>(`${releasePath(name)}/versions`);

export const fetchReleaseVersion = (name: string, version: string) =>
  getDeeploreJson<{ version: ReleaseVersion }>(`${releasePath(name)}/versions/${encodeURIComponent(version)}`).then(
    (response) => response.version,
  );

/** Publish a version; the server answers once every file is stored and the version is registered. */
export const publishReleaseVersion = (
  name: string,
  version: string,
  changelog: string,
  files: { path: string; source: string }[],
  deletions: string[],
) =>
  (
    postJson({
      relativeUrl: `${API}${releasePath(name)}/versions`,
      data: { version, changelog, files, deletions },
    }) as Promise<{ version: ReleaseVersion }>
  ).then((response) => response.version);

export const fetchGitlabRepos = () =>
  getDeeploreJson<{ repos: GitlabRepo[] }>('/gitlab/repos').then((response) => response.repos);

export const fetchGitlabCommits = (repo: string) =>
  getDeeploreJson<{ default_branch: string; commits: GitlabCommit[] }>('/gitlab/commits', { repo });

export const fetchGitlabTree = (repo: string, commit: string, dir: string) =>
  getDeeploreJson<{ entries: { name: string; path: string; is_dir: boolean; source: string }[] }>('/gitlab/tree', {
    repo,
    commit,
    dir,
  }).then((response) =>
    response.entries.map(
      (entry): SourceEntry => ({
        name: entry.name,
        path: entry.path,
        isDir: entry.is_dir,
        source: entry.source,
      }),
    ),
  );

// ===== MLflow requests =====

interface RunsPage {
  runs?: {
    info: { run_id: string; run_name?: string; experiment_id: string; artifact_uri: string };
    data?: { tags?: { key: string; value: string }[] };
  }[];
  next_page_token?: string;
}

const getRunNumber = (run: SourceRun) => Number(/^r?(\d+)$/.exec(run.runNum ?? '')?.[1] ?? -1);

/** List the runs of a project's experiments, highest run number first; runs without a number come last. */
export const fetchProjectRuns = async (project: string): Promise<SourceRun[]> => {
  const { experiments = [] } = (await getJson({
    relativeUrl: 'ajax-api/2.0/mlflow/experiments/search',
    data: { max_results: '1000', filter: `tags.project = '${project}'` },
  })) as { experiments?: { experiment_id: string; name: string }[] };
  if (!experiments.length) {
    return [];
  }
  const experimentNames = new Map(experiments.map((experiment) => [experiment.experiment_id, experiment.name]));
  const runs: SourceRun[] = [];
  let pageToken: string | undefined;
  do {
    const page = (await postJson({
      relativeUrl: 'ajax-api/2.0/mlflow/runs/search',
      data: {
        experiment_ids: experiments.map((experiment) => experiment.experiment_id),
        max_results: 1000,
        page_token: pageToken,
      },
    })) as RunsPage;
    for (const { info, data } of page.runs ?? []) {
      runs.push({
        runId: info.run_id,
        runNum: data?.tags?.find((tag) => tag.key === 'run_num')?.value ?? null,
        runName: info.run_name ?? info.run_id,
        experimentName: experimentNames.get(info.experiment_id) ?? info.experiment_id,
        artifactUri: info.artifact_uri,
      });
    }
    pageToken = page.next_page_token || undefined;
  } while (pageToken);
  return runs.sort((first, second) => getRunNumber(second) - getRunNumber(first));
};

/** List one artifact directory of a run; each entry's source is its URL under the run's artifact URI. */
export const fetchRunArtifacts = async (run: SourceRun, dir: string): Promise<SourceEntry[]> => {
  const { files = [] } = (await getJson({
    relativeUrl: 'ajax-api/2.0/mlflow/artifacts/list',
    data: { run_uuid: run.runId, path: dir },
  })) as { files?: { path: string; is_dir: boolean }[] };
  return [...files]
    .sort((first, second) => Number(second.is_dir) - Number(first.is_dir) || first.path.localeCompare(second.path))
    .map((file) => ({
      name: file.path.split('/').pop() ?? file.path,
      path: file.path,
      isDir: file.is_dir,
      source: `${run.artifactUri.replace(/\/+$/, '')}/${file.path}`,
    }));
};
