/**
 * Datasets page: dataset list, dataset versions, dataset creation, dataset lifecycle, dataset details, then
 * page state.
 * Its first three sections, labels and actions mirror the Releases page through DeeplorePageUi; a fourth
 * holds the statistics of the latest registered version.
 * Naming: handle* responds to interactions; get* derives a display value; fetch* reads the server.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  AutoComplete,
  Button,
  Checkbox,
  Header,
  Input,
  Modal,
  Spacer,
  Spinner,
  Table,
  TableCell,
  TableHeader,
  TableRow,
  Tag,
  Typography,
  useDesignSystemTheme,
  useLegacyNotification,
} from '@databricks/design-system';
import { ScrollablePageWrapper } from '../../../common/components/ScrollablePageWrapper';
import { useSearchParams } from '../../../common/utils/RoutingUtils';
import {
  COLUMN_WIDTHS,
  FieldLabel,
  FieldTable,
  Identifier,
  KeyButton,
  LifecycleButton,
  Numeric,
  PageSection,
  StatusTag,
  TAG_COLORS,
  TableBlock,
  Timestamp,
  VersionsTable,
  getErrorMessage,
  getFixedColumn,
  getFlexColumn,
  getRowStyle,
  type LifecycleAction,
  type VersionRow,
} from '../shared/DeeplorePageUi';
import { DatasetStatsChart } from './DatasetStatsChart';
import { DatasetVersionForm } from './DatasetVersionForm';
import {
  DATASET_SPLITS,
  archiveDataset,
  compareDatasetVersions,
  createDataset,
  deleteDataset,
  fetchDatasetReleases,
  fetchDatasets,
  fetchDatasetsWithArchived,
  fetchDatasetVersions,
  getDatasetHashes,
  isReleaseJobActive,
  POLL_INTERVAL_MS,
  unarchiveDataset,
  type DatasetMetadata,
  type DatasetSummary,
  type DatasetVersion,
  type ReleaseFinding,
} from './datasetsApi';

const QUERY_OPTIONS = { refetchOnWindowFocus: false, retry: false } as const;

// ===== Dataset list =====

// The same columns as the Releases list, with the directory in place of the storage plus what is on disk.
const DATASET_COLUMNS = {
  name: getFixedColumn(COLUMN_WIDTHS.name),
  status: getFixedColumn(COLUMN_WIDTHS.status),
  directory: getFlexColumn(),
  units: getFixedColumn(COLUMN_WIDTHS.units),
  version: getFixedColumn(COLUMN_WIDTHS.version),
  time: getFixedColumn(COLUMN_WIDTHS.time),
  count: getFixedColumn(COLUMN_WIDTHS.end),
};

/** The release time of a registered version; versions registered from history have none recorded. */
const getReleaseTime = (release?: DatasetVersion | null) => (release?.git_commit ? release.created_at : undefined);

const DatasetsTable = ({
  datasets,
  selectedName,
  onSelect,
}: {
  datasets: DatasetSummary[];
  selectedName?: string;
  onSelect: (name: string) => void;
}) => {
  const { theme } = useDesignSystemTheme();
  return (
    <TableBlock>
      <Table aria-label="Datasets" css={{ minWidth: 1140, minHeight: 0 }}>
        <TableRow isHeader>
          <TableHeader componentId="mlflow.datasets.list.name" {...DATASET_COLUMNS.name}>
            Dataset
          </TableHeader>
          <TableHeader componentId="mlflow.datasets.list.status" {...DATASET_COLUMNS.status}>
            Status
          </TableHeader>
          <TableHeader componentId="mlflow.datasets.list.directory" {...DATASET_COLUMNS.directory}>
            Directory
          </TableHeader>
          <TableHeader componentId="mlflow.datasets.list.units" {...DATASET_COLUMNS.units}>
            On disk
          </TableHeader>
          <TableHeader componentId="mlflow.datasets.list.version" {...DATASET_COLUMNS.version}>
            Latest version
          </TableHeader>
          <TableHeader componentId="mlflow.datasets.list.time" {...DATASET_COLUMNS.time}>
            Release time
          </TableHeader>
          <TableHeader componentId="mlflow.datasets.list.count" {...DATASET_COLUMNS.count}>
            Versions
          </TableHeader>
        </TableRow>
        {datasets.map((dataset) => {
          const latestVersion = dataset.latest_release?.version ?? dataset.metadata?.version;
          const releaseTime = getReleaseTime(dataset.latest_release);
          return (
            <TableRow
              key={dataset.name}
              onClick={() => onSelect(dataset.name)}
              css={getRowStyle(dataset.name === selectedName, theme.colors.actionDefaultBackgroundHover)}
            >
              <TableCell {...DATASET_COLUMNS.name}>
                <KeyButton
                  componentId="mlflow.datasets.list.select"
                  label={dataset.name}
                  selected={dataset.name === selectedName}
                  onSelect={() => onSelect(dataset.name)}
                />
              </TableCell>
              <TableCell {...DATASET_COLUMNS.status}>
                <StatusTag status={dataset.status} />
              </TableCell>
              <TableCell {...DATASET_COLUMNS.directory}>
                {dataset.repo ? (
                  `${dataset.repo}/data/${dataset.name}`
                ) : (
                  <Typography.Hint>Repository is unavailable</Typography.Hint>
                )}
              </TableCell>
              <TableCell {...DATASET_COLUMNS.units} wrapContent={false}>
                <div css={{ display: 'flex', gap: theme.spacing.xs, overflow: 'hidden' }}>
                  {Object.keys(dataset.units).length ? (
                    Object.entries(dataset.units).map(([unit, exists]) => (
                      <Tag
                        key={unit}
                        componentId="mlflow.datasets.list.unit"
                        color={TAG_COLORS[exists ? 'present' : 'absent']}
                        title={exists ? 'Directory exists and will be released' : 'Directory is missing'}
                        css={{ margin: 0 }}
                      >
                        {unit}
                      </Tag>
                    ))
                  ) : (
                    <Typography.Hint>Unavailable</Typography.Hint>
                  )}
                </div>
              </TableCell>
              <TableCell {...DATASET_COLUMNS.version}>
                {latestVersion ? (
                  <Numeric>{latestVersion}</Numeric>
                ) : (
                  <Typography.Hint>{dataset.metadata ? 'Not versioned' : 'Unavailable'}</Typography.Hint>
                )}
              </TableCell>
              <TableCell {...DATASET_COLUMNS.time}>
                {releaseTime ? <Timestamp ms={releaseTime} /> : <Typography.Hint>Not released</Typography.Hint>}
              </TableCell>
              <TableCell {...DATASET_COLUMNS.count}>
                <Numeric>{dataset.release_count}</Numeric>
              </TableCell>
            </TableRow>
          );
        })}
      </Table>
    </TableBlock>
  );
};

// ===== Dataset versions =====

// The working tree of a dataset that was never released has no version yet.
const UNVERSIONED = 'unversioned';

/** One version of a dataset: registered, only in its changelog, or only in the working tree. */
interface DatasetVersionView {
  version: string;
  change: string | null;
  release?: DatasetVersion;
  local: boolean;
}

/** Every known version, newest first: registered releases, older changelog entries and the working tree. */
const getDatasetVersions = (dataset: DatasetSummary, released: DatasetVersion[]): DatasetVersionView[] => {
  const changes = new Map((dataset.changelog ?? []).flatMap((entry) => Object.entries(entry)));
  const releases = new Map(released.map((release) => [release.version, release]));
  if (dataset.latest_release && !releases.has(dataset.latest_release.version)) {
    releases.set(dataset.latest_release.version, dataset.latest_release);
  }
  const localVersion = dataset.metadata ? dataset.metadata.version ?? UNVERSIONED : undefined;
  const local = localVersion && !releases.has(localVersion) ? localVersion : undefined;
  const versions = new Set([...changes.keys(), ...releases.keys(), ...(local ? [local] : [])]);
  return [...versions].sort(compareDatasetVersions).map((version) => ({
    version,
    change: releases.get(version)?.change ?? changes.get(version) ?? null,
    release: releases.get(version),
    local: version === local,
  }));
};

const getVersionRow = (view: DatasetVersionView): VersionRow => {
  const releaseTime = getReleaseTime(view.release);
  return {
    version: view.version,
    changelog: view.change,
    time: releaseTime ?? (view.local ? 'Working tree' : view.release ? 'Not recorded' : 'No snapshot'),
    end: view.release?.released_by ? <span title={view.release.released_by}>{view.release.released_by}</span> : null,
  };
};

/**
 * Section 3's content: the metadata.yaml the selected version was released with, as a field table. The
 * changelog, release time and releaser are in its row of the versions table, so they are not repeated.
 */
const DatasetVersionFields = ({ dataset, view }: { dataset: DatasetSummary; view: DatasetVersionView }) => {
  const { theme } = useDesignSystemTheme();
  const metadata: DatasetMetadata | null | undefined = view.release
    ? view.release.metadata
    : view.local
    ? dataset.metadata
    : undefined;
  if (!metadata) {
    return <Typography.Hint>Released before MLflow recorded releases; only its changelog is kept.</Typography.Hint>;
  }
  const hashes = view.release?.hashes ?? getDatasetHashes(metadata);
  const notReleased = <Typography.Hint>{view.local ? 'Not released yet' : 'Not available'}</Typography.Hint>;
  return (
    <>
      {view.local && (
        <Typography.Hint>Working tree: edit data/{dataset.name}/metadata.yaml, then release it.</Typography.Hint>
      )}
      <FieldTable
        label="Version details"
        rows={[
          {
            title: 'Git commit',
            value: view.release?.git_commit ? <Identifier>{view.release.git_commit}</Identifier> : notReleased,
          },
          {
            title: 'Git tag',
            value: view.release?.git_tag ? <Identifier>{view.release.git_tag}</Identifier> : notReleased,
          },
          { title: 'Source', value: metadata.source || <Typography.Hint>Not specified</Typography.Hint> },
          {
            title: 'Metrics',
            value: metadata.metrics?.length ? (
              <div css={{ display: 'flex', flexWrap: 'wrap', gap: theme.spacing.xs }}>
                {metadata.metrics.map((metric) => (
                  <Tag key={metric} componentId="mlflow.datasets.details.metric" color="default" css={{ margin: 0 }}>
                    {metric}
                  </Tag>
                ))}
              </div>
            ) : (
              <Typography.Hint>None configured</Typography.Hint>
            ),
          },
          ...DATASET_SPLITS.map((split) => ({
            title: `${split[0].toUpperCase()}${split.slice(1)} hash`,
            value: <Identifier>{hashes[split] ?? 'null'}</Identifier>,
          })),
        ]}
      />
    </>
  );
};

// ===== Dataset creation =====

/** Register a dataset and write its metadata.yaml template; data is prepared afterwards. */
const DatasetCreateModal = ({
  repos,
  onClose,
  onCreated,
}: {
  repos: string[];
  onClose: () => void;
  onCreated: (name: string) => void;
}) => {
  const { theme } = useDesignSystemTheme();
  const [repo, setRepo] = useState(repos[0] ?? '');
  const [name, setName] = useState('');
  const [source, setSource] = useState('');
  const [metrics, setMetrics] = useState('');
  const [error, setError] = useState<string>();
  const [submitting, setSubmitting] = useState(false);
  const nameIsValid = /^[a-z][a-z0-9-]*$/.test(name);
  const handleCreate = async () => {
    setSubmitting(true);
    setError(undefined);
    try {
      const metricNames = metrics
        .split(',')
        .map((metric) => metric.trim())
        .filter(Boolean);
      await createDataset(repo.trim(), name, source.trim(), metricNames);
      onCreated(name);
    } catch (createError) {
      setError(getErrorMessage(createError));
    } finally {
      setSubmitting(false);
    }
  };
  const fieldStyles = { marginTop: theme.spacing.md, marginBottom: theme.spacing.xs };
  return (
    <Modal
      componentId="mlflow.datasets.create"
      visible
      title="Create dataset"
      okText="Create"
      cancelText="Cancel"
      okButtonProps={{ disabled: submitting || !repo.trim() || !nameIsValid || !source.trim() }}
      onCancel={onClose}
      onOk={handleCreate}
    >
      <Typography.Hint>
        The dataset directory is fixed to data/&lt;name&gt; inside the repository. Creating registers the name and
        writes a metadata.yaml template; nothing is committed until the first release.
      </Typography.Hint>
      <div css={fieldStyles}>
        <FieldLabel htmlFor="dataset-create-repo">Git repository</FieldLabel>
      </div>
      <AutoComplete
        value={repo}
        onChange={(value: string) => setRepo(value)}
        options={repos.map((path) => ({ value: path, label: path }))}
        filterOption={(input, option) =>
          String(option?.value ?? '')
            .toLowerCase()
            .includes(input.toLowerCase())
        }
        css={{ width: '100%' }}
      >
        <Input
          id="dataset-create-repo"
          componentId="mlflow.datasets.create.repo"
          aria-label="Git repository"
          aria-describedby="dataset-create-repo-hint"
          placeholder="Select or enter an absolute repository path"
        />
      </AutoComplete>
      <Typography.Hint id="dataset-create-repo-hint">
        Enter an existing Git repository on the MLflow server. The directory must be accessible to the server.
      </Typography.Hint>
      <div css={fieldStyles}>
        <FieldLabel htmlFor="dataset-create-name">Name</FieldLabel>
      </div>
      <Input
        id="dataset-create-name"
        componentId="mlflow.datasets.create.name"
        aria-label="Name"
        placeholder="Lowercase letters, digits and hyphens, starting with a letter"
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <div css={fieldStyles}>
        <FieldLabel htmlFor="dataset-create-source">Source</FieldLabel>
      </div>
      <Input
        id="dataset-create-source"
        componentId="mlflow.datasets.create.source"
        aria-label="Source"
        value={source}
        onChange={(event) => setSource(event.target.value)}
      />
      <div css={fieldStyles}>
        <FieldLabel htmlFor="dataset-create-metrics">Metrics</FieldLabel>
      </div>
      <Input
        id="dataset-create-metrics"
        componentId="mlflow.datasets.create.metrics"
        aria-label="Metrics"
        placeholder="Comma-separated; leave empty for a dataset without a test split"
        value={metrics}
        onChange={(event) => setMetrics(event.target.value)}
      />
      {error && (
        <Alert
          componentId="mlflow.datasets.create.error"
          type="error"
          closable={false}
          message="Unable to create the dataset"
          description={error}
          css={{ marginTop: theme.spacing.md }}
        />
      )}
    </Modal>
  );
};

// ===== Dataset lifecycle =====

const LIFECYCLE_ACTIONS: Record<'delete' | 'archive' | 'unarchive', LifecycleAction> = {
  delete: {
    label: 'Delete',
    confirm:
      'removes its directory and its registration. The dataset was never released, so nothing else refers to it.',
    run: deleteDataset,
  },
  archive: {
    label: 'Archive',
    confirm:
      'removes data/<name> from the repository with one pushed commit and hides the dataset. Released versions, ' +
      'git tags and DVC data are kept, and archiving can be undone.',
    run: archiveDataset,
  },
  unarchive: {
    label: 'Unarchive',
    confirm: 'restores data/<name> from the latest release with one pushed commit and lists the dataset again.',
    run: unarchiveDataset,
  },
};

const getLifecycleAction = (dataset: DatasetSummary) =>
  LIFECYCLE_ACTIONS[dataset.status === 'archived' ? 'unarchive' : dataset.status === 'released' ? 'archive' : 'delete'];

// ===== Dataset details =====

/** Sections 2 to 4: the versions of one dataset, the selected version's fields, then the statistics. */
const DatasetDetails = ({
  dataset,
  releasing,
  selectedVersion,
  onReleasingChange,
  onReleased,
  onVersionSelected,
  onChanged,
}: {
  dataset: DatasetSummary;
  releasing: boolean;
  selectedVersion?: string;
  onReleasingChange: (releasing: boolean) => void;
  onReleased: (version: string, warnings: ReleaseFinding[]) => void;
  onVersionSelected: (version: string) => void;
  onChanged: () => void;
}) => {
  const [lifecycleError, setLifecycleError] = useState<string>();
  const versions = useQuery(
    ['deeplore-dataset-versions', dataset.name],
    () => fetchDatasetVersions(dataset.name),
    QUERY_OPTIONS,
  );
  // Polled while a job is active, so its end is seen even with the form closed.
  const jobs = useQuery(['deeplore-dataset-releases', dataset.name], () => fetchDatasetReleases(dataset.name), {
    ...QUERY_OPTIONS,
    refetchInterval: (data) => (data?.some(isReleaseJobActive) ? POLL_INTERVAL_MS : false),
  });
  const canRelease = Boolean(dataset.repo && dataset.metadata) && dataset.status !== 'archived';
  // An active job or an unfinished release opens the form, where it is followed or retried.
  const activeJob = jobs.data?.find(isReleaseJobActive);
  const activeJobId = activeJob?.job_id;
  // A release writes the version to metadata.yaml before registering it; only a stopped one is unfinished.
  const unfinishedVersion = activeJob ? null : dataset.unfinished_version;
  // Once a job ends the listing is re-read, so a release that stopped short shows as unfinished.
  const previousActiveJobId = useRef<string>();
  useEffect(() => {
    if (previousActiveJobId.current && !activeJobId) {
      onChanged();
    }
    previousActiveJobId.current = activeJobId;
  }, [activeJobId, onChanged]);
  useEffect(() => {
    if (canRelease && (activeJobId || unfinishedVersion)) {
      onReleasingChange(true);
    }
  }, [canRelease, activeJobId, unfinishedVersion, onReleasingChange]);

  const views = getDatasetVersions(dataset, versions.data ?? []);
  const shownView = views.find((view) => view.version === selectedVersion) ?? views[0];
  const action = getLifecycleAction(dataset);

  return (
    <>
      <PageSection
        title={`Versions of ${dataset.name}`}
        actions={
          <>
            {/* The reason sits on a wrapper: a title on the button would replace its accessible name. */}
            <span
              title={
                dataset.status === 'archived'
                  ? 'Unarchive the dataset to release a new version'
                  : canRelease
                  ? undefined
                  : 'Only a dataset with a local repository and metadata.yaml is released'
              }
            >
              <Button
                componentId="mlflow.datasets.release.open"
                type="primary"
                disabled={releasing || !canRelease}
                onClick={() => onReleasingChange(true)}
              >
                Release
              </Button>
            </span>
            <LifecycleButton
              name={dataset.name}
              action={action}
              disabled={releasing}
              onChanged={onChanged}
              onError={setLifecycleError}
            />
          </>
        }
      >
        {lifecycleError && (
          <Alert
            componentId="mlflow.datasets.lifecycle.error"
            type="error"
            closable={false}
            message={`${action.label} failed`}
            description={<span css={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{lifecycleError}</span>}
          />
        )}
        {dataset.error && (
          <Alert componentId="mlflow.datasets.details.error" type="warning" closable={false} message={dataset.error} />
        )}
        {releasing ? (
          <DatasetVersionForm dataset={dataset} onReleased={onReleased} onCancel={() => onReleasingChange(false)} />
        ) : (
          <>
            {activeJob && (
              <Alert
                componentId="mlflow.datasets.release.active_hint"
                type="info"
                closable={false}
                message={`${activeJob.dry_run ? 'Check' : 'Release'} ${
                  activeJob.version
                } is in progress; open Release to follow it.`}
              />
            )}
            {unfinishedVersion && (
              <Alert
                componentId="mlflow.datasets.release.unfinished_hint"
                type="warning"
                closable={false}
                message={`Release ${unfinishedVersion} is committed but not registered; open Release to retry it.`}
              />
            )}
            {versions.error && (
              <Alert
                componentId="mlflow.datasets.versions.error"
                type="error"
                closable={false}
                message="Unable to load versions"
                description={getErrorMessage(versions.error)}
              />
            )}
            {versions.isLoading ? (
              <div role="status">
                <Spinner size="small" /> Loading versions...
              </div>
            ) : views.length ? (
              <VersionsTable
                rows={views.map(getVersionRow)}
                endTitle="Released by"
                selectedVersion={shownView?.version}
                onSelect={onVersionSelected}
              />
            ) : (
              <Typography.Hint>No version yet.</Typography.Hint>
            )}
          </>
        )}
      </PageSection>
      {!releasing && shownView && (
        <PageSection title={`${dataset.name} ${shownView.version}`}>
          <DatasetVersionFields dataset={dataset} view={shownView} />
        </PageSection>
      )}
      {/* The snapshot registered with the latest version, never the working tree's stats.json. */}
      {dataset.latest_release?.stats?.length ? (
        <PageSection title="Statistics">
          <DatasetStatsChart records={dataset.latest_release.stats} />
        </PageSection>
      ) : null}
    </>
  );
};

// ===== Page =====

/** List the datasets of known repositories, their versions, and release new versions. */
const DatasetsPage = () => {
  const { theme } = useDesignSystemTheme();
  const queryClient = useQueryClient();
  const [notifications, notificationHolder] = useLegacyNotification();
  const [refreshing, setRefreshing] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedName = searchParams.get('name');
  const selectedVersion = searchParams.get('version') ?? undefined;
  const [showArchived, setShowArchived] = useState(false);
  const [creating, setCreating] = useState(false);
  const [releasingName, setReleasingName] = useState<string>();
  // The default listing shares its cache entry with the run page's dataset links.
  const datasets = useQuery(
    showArchived ? ['deeplore-datasets', 'with-archived'] : ['deeplore-datasets'],
    showArchived ? fetchDatasetsWithArchived : fetchDatasets,
    QUERY_OPTIONS,
  );
  const refetchDatasets = datasets.refetch;
  const listed = datasets.data?.datasets ?? [];
  const selected = selectedName ? listed.find((dataset) => dataset.name === selectedName) : listed[0];

  const handleSelected = (name: string, version?: string) => {
    setReleasingName(undefined);
    setSearchParams({ name, ...(version ? { version } : {}) });
  };
  const handleChanged = useCallback(() => {
    refetchDatasets();
    queryClient.invalidateQueries(['deeplore-datasets']);
    queryClient.invalidateQueries(['deeplore-dataset-versions']);
  }, [refetchDatasets, queryClient]);
  const handleReleasingChange = useCallback(
    (releasing: boolean) => setReleasingName(releasing ? selected?.name : undefined),
    [selected?.name],
  );
  const handleReleased = useCallback(
    (version: string, warnings: ReleaseFinding[]) => {
      const name = selected?.name as string;
      setReleasingName(undefined);
      handleChanged();
      setSearchParams({ name, version });
      // A notification, unlike an inline alert, does not push the page down.
      notifications.success({
        message: `Released ${name} ${version}.`,
        description: warnings.length
          ? `${warnings.length} warning(s): ${warnings.map((warning) => warning.message).join('; ')}`
          : undefined,
      });
    },
    [selected?.name, handleChanged, setSearchParams, notifications],
  );
  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([
        datasets.refetch(),
        queryClient.invalidateQueries(['deeplore-dataset-versions']),
        queryClient.invalidateQueries(['deeplore-dataset-releases']),
        queryClient.invalidateQueries(['deeplore-dataset-release']),
      ]);
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <ScrollablePageWrapper>
      {notificationHolder}
      <Spacer shrinks={false} />
      <Header
        title="Datasets"
        buttons={
          <>
            <Checkbox
              componentId="mlflow.datasets.show_archived"
              isChecked={showArchived}
              onChange={(checked) => setShowArchived(Boolean(checked))}
            >
              Show archived
            </Checkbox>
            <Button
              componentId="mlflow.datasets.create.open"
              type="primary"
              disabled={datasets.isLoading || Boolean(datasets.error)}
              onClick={() => setCreating(true)}
            >
              Create
            </Button>
            <Button
              componentId="mlflow.datasets.refresh"
              disabled={datasets.isFetching || refreshing}
              onClick={handleRefresh}
            >
              Refresh
            </Button>
          </>
        }
      />
      {creating && (
        <DatasetCreateModal
          repos={datasets.data?.repos ?? []}
          onClose={() => setCreating(false)}
          onCreated={(name) => {
            setCreating(false);
            refetchDatasets();
            handleSelected(name);
          }}
        />
      )}
      <Spacer shrinks={false} />
      {datasets.error ? (
        <Alert
          componentId="mlflow.datasets.error"
          type="error"
          closable={false}
          message="Unable to load datasets"
          description={getErrorMessage(datasets.error)}
        />
      ) : datasets.isLoading ? (
        <div role="status">
          <Spinner size="small" /> Loading datasets...
        </div>
      ) : (
        <div css={{ display: 'flex', flexDirection: 'column', gap: theme.spacing.lg }}>
          <PageSection title="All datasets">
            {datasets.data?.repos.length === 0 && (
              <Alert
                componentId="mlflow.datasets.no_repos"
                type="info"
                closable={false}
                message="No dataset repositories yet"
                description="Create a dataset and enter the path of an existing Git repository on the MLflow server."
              />
            )}
            {listed.length > 0 && (
              <DatasetsTable
                datasets={listed}
                selectedName={selected?.name}
                onSelect={(name) => handleSelected(name)}
              />
            )}
            {listed.length === 0 && Boolean(datasets.data?.repos.length) && (
              <Typography.Hint>No datasets found in the known repositories.</Typography.Hint>
            )}
          </PageSection>
          {selected && (
            <DatasetDetails
              key={selected.name}
              dataset={selected}
              releasing={releasingName === selected.name}
              selectedVersion={selectedVersion}
              onReleasingChange={handleReleasingChange}
              onReleased={handleReleased}
              onVersionSelected={(version) => handleSelected(selected.name, version)}
              onChanged={handleChanged}
            />
          )}
          <Spacer shrinks={false} />
        </div>
      )}
    </ScrollablePageWrapper>
  );
};

export default DatasetsPage;
