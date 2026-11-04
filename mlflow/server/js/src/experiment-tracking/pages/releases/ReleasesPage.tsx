/**
 * Releases page: downloads, release list, file list and preview, release creation, release lifecycle,
 * release details, then page state.
 * A release is a package of files for embedded devices; each version is immutable and downloads as one zip.
 * Its three sections, labels and actions mirror the Datasets page through DeeplorePageUi.
 * Naming: handle* responds to interactions; get* derives a display value.
 */
import { useCallback, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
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
  Typography,
  useDesignSystemTheme,
  useLegacyNotification,
} from '@databricks/design-system';
import { ScrollablePageWrapper } from '../../../common/components/ScrollablePageWrapper';
import { getReleaseArtifactRunUuid } from '../../../common/utils/ArtifactUtils';
import { useSearchParams } from '../../../common/utils/RoutingUtils';
import ShowArtifactPage from '../../components/artifact-view-components/ShowArtifactPage';
import {
  BlockHeader,
  COLUMN_WIDTHS,
  CopyIconButton,
  DownloadIconButton,
  ErrorText,
  ExternalLink,
  Field,
  FieldLabel,
  FieldList,
  Identifier,
  KeyButton,
  LifecycleButton,
  Numeric,
  PageSection,
  StatusTag,
  TableBlock,
  Timestamp,
  VersionsTable,
  getErrorMessage,
  getFixedColumn,
  getFlexColumn,
  getRowStyle,
  type LifecycleAction,
} from '../shared/DeeplorePageUi';
import { ReleaseVersionForm } from './ReleaseVersionForm';
import {
  RELEASE_NAME_PATTERN,
  archiveRelease,
  fetchReleaseVersion,
  fetchReleaseVersions,
  fetchReleases,
  getSizeLabel,
  unarchiveRelease,
  type ReleaseFile,
  type ReleaseManifest,
  type ReleaseSummary,
  type ReleaseVersion,
} from './releasesApi';

const QUERY_OPTIONS = { refetchOnWindowFocus: false, retry: false } as const;

// ===== Downloads =====

/** Download a stored file and copy its login-free URL, e.g. for wget. */
const DownloadActions = ({ url, what }: { url: string | null; what: string }) => {
  const { theme } = useDesignSystemTheme();
  if (!url) {
    return <Typography.Hint title="The artifact root is not served over HTTP">No URL</Typography.Hint>;
  }
  return (
    <div css={{ display: 'flex', gap: theme.spacing.xs }}>
      <DownloadIconButton url={url} what={what} />
      <CopyIconButton url={url} what={what} />
    </div>
  );
};

// ===== Release list =====

// The same columns as the Datasets list, with the storage in place of the directory.
const RELEASE_COLUMNS = {
  name: getFixedColumn(COLUMN_WIDTHS.name),
  status: getFixedColumn(COLUMN_WIDTHS.status),
  storage: getFlexColumn(),
  version: getFixedColumn(COLUMN_WIDTHS.version),
  time: getFixedColumn(COLUMN_WIDTHS.time),
  count: getFixedColumn(COLUMN_WIDTHS.end),
};

const ReleasesTable = ({
  releases,
  selectedName,
  onSelect,
}: {
  releases: ReleaseSummary[];
  selectedName?: string;
  onSelect: (name: string) => void;
}) => {
  const { theme } = useDesignSystemTheme();
  return (
    <TableBlock>
      <Table aria-label="Releases" css={{ minWidth: 880, minHeight: 0 }}>
        <TableRow isHeader>
          <TableHeader componentId="mlflow.releases.list.name" {...RELEASE_COLUMNS.name}>
            Release
          </TableHeader>
          <TableHeader componentId="mlflow.releases.list.status" {...RELEASE_COLUMNS.status}>
            Status
          </TableHeader>
          <TableHeader componentId="mlflow.releases.list.storage" {...RELEASE_COLUMNS.storage}>
            Storage
          </TableHeader>
          <TableHeader componentId="mlflow.releases.list.version" {...RELEASE_COLUMNS.version}>
            Latest version
          </TableHeader>
          <TableHeader componentId="mlflow.releases.list.time" {...RELEASE_COLUMNS.time}>
            Release time
          </TableHeader>
          <TableHeader componentId="mlflow.releases.list.count" {...RELEASE_COLUMNS.count}>
            Versions
          </TableHeader>
        </TableRow>
        {releases.map((release) => (
          <TableRow
            key={release.name}
            onClick={() => onSelect(release.name)}
            css={getRowStyle(release.name === selectedName, theme.colors.actionDefaultBackgroundHover)}
          >
            <TableCell {...RELEASE_COLUMNS.name}>
              <KeyButton
                componentId="mlflow.releases.list.select"
                label={release.name}
                selected={release.name === selectedName}
                onSelect={() => onSelect(release.name)}
              />
            </TableCell>
            <TableCell {...RELEASE_COLUMNS.status}>
              <StatusTag status={release.status} />
            </TableCell>
            <TableCell {...RELEASE_COLUMNS.storage}>
              {release.storage_url ?? <Typography.Hint>Not served over HTTP</Typography.Hint>}
            </TableCell>
            <TableCell {...RELEASE_COLUMNS.version}>
              <Numeric>{release.latest.version}</Numeric>
            </TableCell>
            <TableCell {...RELEASE_COLUMNS.time}>
              <Timestamp ms={release.latest.release_time} />
            </TableCell>
            <TableCell {...RELEASE_COLUMNS.count}>
              <Numeric>{release.version_count}</Numeric>
            </TableCell>
          </TableRow>
        ))}
      </Table>
    </TableBlock>
  );
};

// ===== File list and preview =====

// The manifest lists first: it describes every file below it.
type ListedFile = ReleaseFile | ReleaseManifest;

const FILE_COLUMNS = {
  path: getFlexColumn(),
  size: getFixedColumn(COLUMN_WIDTHS.size),
  md5: getFixedColumn(COLUMN_WIDTHS.md5),
  source: getFlexColumn(),
  file: getFixedColumn(COLUMN_WIDTHS.end),
};

const ReleaseFilesTable = ({
  files,
  selectedPath,
  onSelect,
}: {
  files: ListedFile[];
  selectedPath?: string;
  onSelect: (path: string) => void;
}) => {
  const { theme } = useDesignSystemTheme();
  return (
    <TableBlock>
      <Table aria-label="Files" css={{ minWidth: 880, minHeight: 0 }}>
        <TableRow isHeader>
          <TableHeader componentId="mlflow.releases.files.path" {...FILE_COLUMNS.path}>
            Path
          </TableHeader>
          <TableHeader componentId="mlflow.releases.files.size" {...FILE_COLUMNS.size}>
            Size
          </TableHeader>
          <TableHeader componentId="mlflow.releases.files.md5" {...FILE_COLUMNS.md5}>
            MD5
          </TableHeader>
          <TableHeader componentId="mlflow.releases.files.source" {...FILE_COLUMNS.source}>
            Source
          </TableHeader>
          <TableHeader componentId="mlflow.releases.files.file" {...FILE_COLUMNS.file}>
            File
          </TableHeader>
        </TableRow>
        {files.map((file) => (
          <TableRow
            key={file.path}
            onClick={() => onSelect(file.path)}
            css={getRowStyle(file.path === selectedPath, theme.colors.actionDefaultBackgroundHover)}
          >
            <TableCell {...FILE_COLUMNS.path}>
              <KeyButton
                componentId="mlflow.releases.files.select"
                label={file.path}
                selected={file.path === selectedPath}
                onSelect={() => onSelect(file.path)}
              />
            </TableCell>
            <TableCell {...FILE_COLUMNS.size}>
              <Numeric>{getSizeLabel(file.size)}</Numeric>
            </TableCell>
            <TableCell {...FILE_COLUMNS.md5}>
              <Identifier>{file.md5}</Identifier>
            </TableCell>
            <TableCell {...FILE_COLUMNS.source}>
              {'source' in file ? (
                <ExternalLink href={file.source} />
              ) : (
                <Typography.Hint>Generated by MLflow; lists every file of the version</Typography.Hint>
              )}
            </TableCell>
            <TableCell {...FILE_COLUMNS.file}>
              <DownloadActions url={file.url} what={file.path} />
            </TableCell>
          </TableRow>
        ))}
      </Table>
    </TableBlock>
  );
};

/** Preview one stored file with the run artifact viewers, which read it through the release file endpoint. */
const ReleaseFilePreview = ({ version, file }: { version: ReleaseVersion; file: ListedFile }) => {
  const { theme } = useDesignSystemTheme();
  return (
    <section
      aria-label={`Preview of ${file.path}`}
      css={{
        display: 'flex',
        flexDirection: 'column',
        height: 520,
        border: `1px solid ${theme.colors.border}`,
        borderRadius: theme.borders.borderRadiusMd,
        overflow: 'hidden',
      }}
    >
      <ShowArtifactPage
        key={`${version.version}/${file.path}`}
        runUuid={getReleaseArtifactRunUuid(version.name, version.version)}
        artifactRootUri=""
        experimentId=""
        path={file.path}
        size={file.size}
        isDirectory={false}
      />
    </section>
  );
};

// ===== Release creation =====

/** Name a new release; the release form then releases its first version. */
const ReleaseCreateModal = ({
  existing,
  onClose,
  onCreate,
}: {
  existing: Set<string>;
  onClose: () => void;
  onCreate: (name: string) => void;
}) => {
  const { theme } = useDesignSystemTheme();
  const [name, setName] = useState('');
  const error = !name
    ? undefined
    : !RELEASE_NAME_PATTERN.test(name)
    ? 'Use lowercase letters and digits, joined by single hyphens.'
    : existing.has(name)
    ? `Release ${name} already exists, archived ones included; release a new version of it instead.`
    : undefined;
  return (
    <Modal
      componentId="mlflow.releases.create"
      visible
      title="Create release"
      okText="Create"
      cancelText="Cancel"
      okButtonProps={{ disabled: !name || Boolean(error) }}
      onCancel={onClose}
      onOk={() => onCreate(name)}
    >
      <div css={{ display: 'flex', flexDirection: 'column', gap: theme.spacing.sm }}>
        <Typography.Hint>
          A release is a package of files released together, for example one on-device model with its metadata. The name
          is permanent; the release exists once its first version is released.
        </Typography.Hint>
        <FieldLabel htmlFor="release-create-name">Name</FieldLabel>
        <Input
          id="release-create-name"
          componentId="mlflow.releases.create.name"
          aria-label="Name"
          placeholder="e.g. deepdet"
          value={name}
          onChange={(event) => setName(event.target.value.trim())}
          validationState={error ? 'error' : undefined}
        />
        {/* The line is reserved so that the dialog keeps its height while the name is typed. */}
        <div css={{ minHeight: 20 }}>{error && <ErrorText>{error}</ErrorText>}</div>
      </div>
    </Modal>
  );
};

// ===== Release lifecycle =====

const LIFECYCLE_ACTIONS: Record<'archive' | 'unarchive', LifecycleAction> = {
  archive: {
    label: 'Archive',
    confirm:
      'hides <name> from the list and stops new versions. Its versions, files and download URLs are kept, and ' +
      'archiving can be undone.',
    run: archiveRelease,
  },
  unarchive: {
    label: 'Unarchive',
    confirm: 'lists <name> again and allows new versions.',
    run: unarchiveRelease,
  },
};

// ===== Release details =====

/** Sections 2 and 3: the versions of one release, then the selected version with its files. */
const ReleaseDetails = ({
  name,
  release,
  releasing,
  selectedVersion,
  selectedPath,
  onReleasingChange,
  onReleased,
  onVersionSelected,
  onFileSelected,
  onChanged,
}: {
  name: string;
  // Undefined while the release is being created.
  release?: ReleaseSummary;
  releasing: boolean;
  selectedVersion?: string;
  selectedPath?: string;
  onReleasingChange: (releasing: boolean) => void;
  onReleased: (version: ReleaseVersion) => void;
  onVersionSelected: (version: string) => void;
  onFileSelected: (version: string, path: string) => void;
  onChanged: () => void;
}) => {
  const [lifecycleError, setLifecycleError] = useState<string>();
  const listing = useQuery(['deeplore-release-versions', name], () => fetchReleaseVersions(name), QUERY_OPTIONS);
  const versions = listing.data?.versions ?? [];
  const archived = release?.status === 'archived';
  const shownVersion = versions.some((version) => version.version === selectedVersion)
    ? selectedVersion
    : versions[0]?.version;
  const detail = useQuery(
    ['deeplore-release-version', name, shownVersion],
    () => fetchReleaseVersion(name, shownVersion as string),
    { ...QUERY_OPTIONS, enabled: Boolean(shownVersion) && !releasing },
  );
  const manifest = detail.data?.manifest;
  const files: ListedFile[] = [...(manifest ? [manifest] : []), ...(detail.data?.files ?? [])];
  const selectedFile = files.find((file) => file.path === selectedPath);

  return (
    <>
      <PageSection
        title={`Versions of ${name}`}
        actions={
          <>
            {/* The reason sits on a wrapper: a title on the button would replace its accessible name. */}
            <span title={archived ? 'Unarchive the release to release a new version' : undefined}>
              <Button
                componentId="mlflow.releases.release.open"
                type="primary"
                disabled={releasing || archived || !listing.data}
                onClick={() => onReleasingChange(true)}
              >
                Release
              </Button>
            </span>
            {release && (
              <LifecycleButton
                name={name}
                action={LIFECYCLE_ACTIONS[archived ? 'unarchive' : 'archive']}
                disabled={releasing}
                onChanged={onChanged}
                onError={setLifecycleError}
              />
            )}
          </>
        }
      >
        {lifecycleError && (
          <Alert
            componentId="mlflow.releases.lifecycle.error"
            type="error"
            closable={false}
            message={`${LIFECYCLE_ACTIONS[archived ? 'unarchive' : 'archive'].label} failed`}
            description={<span css={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{lifecycleError}</span>}
          />
        )}
        {releasing ? (
          <ReleaseVersionForm name={name} onReleased={onReleased} onCancel={() => onReleasingChange(false)} />
        ) : listing.error ? (
          <Alert
            componentId="mlflow.releases.versions.error"
            type="error"
            closable={false}
            message="Unable to load versions"
            description={getErrorMessage(listing.error)}
          />
        ) : listing.isLoading ? (
          <div role="status">
            <Spinner size="small" /> Loading versions...
          </div>
        ) : (
          <VersionsTable
            rows={versions.map((version) => ({
              version: version.version,
              changelog: version.changelog,
              time: version.release_time,
              end: <DownloadActions url={version.download_url} what={`${version.name}-${version.version}.zip`} />,
            }))}
            endTitle="Zip"
            selectedVersion={shownVersion}
            onSelect={onVersionSelected}
          />
        )}
      </PageSection>
      {!releasing && shownVersion && (
        <PageSection title={`${name} ${shownVersion}`}>
          {detail.error ? (
            <Alert
              componentId="mlflow.releases.files.error"
              type="error"
              closable={false}
              message="Unable to load the version"
              description={getErrorMessage(detail.error)}
            />
          ) : detail.isLoading || !detail.data ? (
            <div role="status">
              <Spinner size="small" /> Loading the version...
            </div>
          ) : (
            <>
              <FieldList>
                <Field label="Changelog">
                  <span css={{ whiteSpace: 'pre-wrap' }}>{detail.data.changelog}</span>
                </Field>
                <Field label="Release time">
                  <Timestamp ms={detail.data.release_time} />
                </Field>
              </FieldList>
              <BlockHeader title="Files" />
              <Typography.Hint>
                The zip holds these files under {name}/{shownVersion}/. Select a file to preview it.
              </Typography.Hint>
              <ReleaseFilesTable
                files={files}
                selectedPath={selectedFile?.path}
                onSelect={(path) => onFileSelected(shownVersion, path)}
              />
              {selectedFile && (
                <>
                  <BlockHeader title={`Preview of ${selectedFile.path}`} />
                  <ReleaseFilePreview version={detail.data} file={selectedFile} />
                </>
              )}
            </>
          )}
        </PageSection>
      )}
    </>
  );
};

// ===== Page =====

/** List releases, their versions and files, and release new versions. */
const ReleasesPage = () => {
  const { theme } = useDesignSystemTheme();
  const queryClient = useQueryClient();
  const [notifications, notificationHolder] = useLegacyNotification();
  const [searchParams, setSearchParams] = useSearchParams();
  const [showArchived, setShowArchived] = useState(false);
  const [creating, setCreating] = useState(false);
  const [releasingName, setReleasingName] = useState<string>();
  const [refreshing, setRefreshing] = useState(false);
  const releases = useQuery(['deeplore-releases'], fetchReleases, QUERY_OPTIONS);
  const listed = (releases.data ?? []).filter((release) => showArchived || release.status !== 'archived');
  const urlName = searchParams.get('name');
  const selected = urlName ? listed.find((release) => release.name === urlName) : listed[0];
  // A release being created has no row yet; its form shows until its first version is released.
  const detailsName = releasingName ?? selected?.name;

  const handleSelected = (params: { name: string; version?: string; file?: string }) => {
    setReleasingName(undefined);
    setSearchParams(Object.fromEntries(Object.entries(params).filter(([, value]) => value)) as Record<string, string>);
  };
  const handleChanged = useCallback(() => {
    queryClient.invalidateQueries(['deeplore-releases']);
    queryClient.invalidateQueries(['deeplore-release-versions']);
  }, [queryClient]);
  const handleReleased = async (version: ReleaseVersion) => {
    setReleasingName(undefined);
    await Promise.all([
      queryClient.invalidateQueries(['deeplore-releases']),
      queryClient.invalidateQueries(['deeplore-release-versions', version.name]),
    ]);
    setSearchParams({ name: version.name, version: version.version });
    // A notification, unlike an inline alert, does not push the page down.
    notifications.success({ message: `Released ${version.name} ${version.version}.` });
  };
  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([
        releases.refetch(),
        queryClient.invalidateQueries(['deeplore-release-versions']),
        queryClient.invalidateQueries(['deeplore-release-version']),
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
        title="Releases"
        buttons={
          <>
            <Checkbox
              componentId="mlflow.releases.show_archived"
              isChecked={showArchived}
              onChange={(checked) => setShowArchived(Boolean(checked))}
            >
              Show archived
            </Checkbox>
            <Button
              componentId="mlflow.releases.create.open"
              type="primary"
              disabled={!releases.data}
              onClick={() => setCreating(true)}
            >
              Create
            </Button>
            <Button
              componentId="mlflow.releases.refresh"
              disabled={releases.isFetching || refreshing}
              onClick={handleRefresh}
            >
              Refresh
            </Button>
          </>
        }
      />
      {creating && (
        <ReleaseCreateModal
          existing={new Set((releases.data ?? []).map((release) => release.name))}
          onClose={() => setCreating(false)}
          onCreate={(name) => {
            setCreating(false);
            setReleasingName(name);
          }}
        />
      )}
      <Spacer shrinks={false} />
      {releases.error ? (
        <Alert
          componentId="mlflow.releases.error"
          type="error"
          closable={false}
          message="Unable to load releases"
          description={getErrorMessage(releases.error)}
        />
      ) : releases.isLoading ? (
        <div role="status">
          <Spinner size="small" /> Loading releases...
        </div>
      ) : (
        <div css={{ display: 'flex', flexDirection: 'column', gap: theme.spacing.lg }}>
          <PageSection title="All releases">
            {listed.length > 0 ? (
              <ReleasesTable
                releases={listed}
                selectedName={detailsName}
                onSelect={(name) => handleSelected({ name })}
              />
            ) : (
              <Typography.Hint>No releases yet. Create one with Create.</Typography.Hint>
            )}
          </PageSection>
          {detailsName && (
            <ReleaseDetails
              key={detailsName}
              name={detailsName}
              release={(releases.data ?? []).find((release) => release.name === detailsName)}
              releasing={releasingName === detailsName}
              selectedVersion={searchParams.get('version') ?? undefined}
              selectedPath={searchParams.get('file') ?? undefined}
              onReleasingChange={(releasing) => setReleasingName(releasing ? detailsName : undefined)}
              onReleased={handleReleased}
              onVersionSelected={(version) => handleSelected({ name: detailsName, version })}
              onFileSelected={(version, file) => handleSelected({ name: detailsName, version, file })}
              onChanged={handleChanged}
            />
          )}
          <Spacer shrinks={false} />
        </div>
      )}
    </ScrollablePageWrapper>
  );
};

export default ReleasesPage;
