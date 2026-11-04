/**
 * Releases page: downloads, release list, file list and preview, release creation, release details, then
 * page state.
 * A release is a package of files for embedded devices; each version is immutable and downloads as one zip.
 * Its layout, labels and actions mirror the Datasets page through DeeplorePageUi.
 * Naming: handle* responds to interactions; get* derives a display value.
 */
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Button,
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
  EntityHeader,
  ErrorText,
  ExternalLink,
  Field,
  FieldLabel,
  FieldList,
  Identifier,
  KeyButton,
  Numeric,
  TableBlock,
  Timestamp,
  VersionsTable,
  getErrorMessage,
  getFixedColumn,
  getFlexColumn,
  getRowStyle,
} from '../shared/DeeplorePageUi';
import { ReleaseVersionForm } from './ReleaseVersionForm';
import {
  RELEASE_NAME_PATTERN,
  fetchReleaseVersion,
  fetchReleaseVersions,
  fetchReleases,
  getSizeLabel,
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
    <div css={{ display: 'flex', justifyContent: 'flex-end', gap: theme.spacing.xs }}>
      <DownloadIconButton url={url} what={what} />
      <CopyIconButton url={url} what={what} />
    </div>
  );
};

// ===== Release list =====

// The last three columns line up with the Datasets list and with the versions table.
const RELEASE_COLUMNS = {
  name: getFlexColumn(),
  version: getFixedColumn(COLUMN_WIDTHS.version),
  time: getFixedColumn(COLUMN_WIDTHS.time),
  count: getFixedColumn(COLUMN_WIDTHS.end, 'right'),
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
      <Table aria-label="Releases" css={{ minWidth: 560 }}>
        <TableRow isHeader>
          <TableHeader componentId="mlflow.releases.list.name" {...RELEASE_COLUMNS.name}>
            Release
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
  size: getFixedColumn(COLUMN_WIDTHS.size, 'right'),
  md5: getFixedColumn(COLUMN_WIDTHS.md5),
  source: getFlexColumn(),
  file: getFixedColumn(COLUMN_WIDTHS.end, 'right'),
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
      <Table aria-label="Files" css={{ minWidth: 880 }}>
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
    ? `Release ${name} already exists; release a new version of it instead.`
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

// ===== Release details =====

const ReleaseDetails = ({
  name,
  releasing,
  selectedVersion,
  selectedPath,
  onReleasingChange,
  onReleased,
  onVersionSelected,
  onFileSelected,
}: {
  name: string;
  releasing: boolean;
  selectedVersion?: string;
  selectedPath?: string;
  onReleasingChange: (releasing: boolean) => void;
  onReleased: (version: ReleaseVersion) => void;
  onVersionSelected: (version: string) => void;
  onFileSelected: (version: string, path: string) => void;
}) => {
  const { theme } = useDesignSystemTheme();
  const listing = useQuery(['deeplore-release-versions', name], () => fetchReleaseVersions(name), QUERY_OPTIONS);
  const versions = listing.data?.versions ?? [];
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
    <section
      aria-label={`Release ${name}`}
      css={{ display: 'flex', flexDirection: 'column', gap: theme.spacing.md, minWidth: 0 }}
    >
      <EntityHeader
        title={name}
        actions={
          <Button
            componentId="mlflow.releases.release.open"
            type="primary"
            disabled={releasing || !listing.data}
            onClick={() => onReleasingChange(true)}
          >
            Release
          </Button>
        }
      />
      {releasing ? (
        <ReleaseVersionForm name={name} onReleased={onReleased} onCancel={() => onReleasingChange(false)} />
      ) : (
        <>
          <BlockHeader title="Versions" />
          {listing.error ? (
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
          {shownVersion && (
            <>
              <BlockHeader title={`${name} ${shownVersion}`} />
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
                </>
              )}
              {detail.data && selectedFile && (
                <>
                  <BlockHeader title={`Preview of ${selectedFile.path}`} />
                  <ReleaseFilePreview version={detail.data} file={selectedFile} />
                </>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
};

// ===== Page =====

/** List releases, their versions and files, and release new versions. */
const ReleasesPage = () => {
  const queryClient = useQueryClient();
  const [notifications, notificationHolder] = useLegacyNotification();
  const [searchParams, setSearchParams] = useSearchParams();
  const [creating, setCreating] = useState(false);
  const [releasingName, setReleasingName] = useState<string>();
  const [refreshing, setRefreshing] = useState(false);
  const releases = useQuery(['deeplore-releases'], fetchReleases, QUERY_OPTIONS);
  const listed = releases.data ?? [];
  // A release being created has no row yet; its form shows until its first version is released.
  const selectedName = releasingName ?? searchParams.get('name') ?? listed[0]?.name;

  const handleSelected = (params: { name: string; version?: string; file?: string }) => {
    setReleasingName(undefined);
    setSearchParams(Object.fromEntries(Object.entries(params).filter(([, value]) => value)) as Record<string, string>);
  };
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
          existing={new Set(listed.map((release) => release.name))}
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
        <>
          {listed.length > 0 ? (
            <ReleasesTable
              releases={listed}
              selectedName={selectedName}
              onSelect={(name) => handleSelected({ name })}
            />
          ) : (
            <Typography.Hint>No releases yet. Create one with Create.</Typography.Hint>
          )}
          <Spacer shrinks={false} />
          {selectedName && (
            <ReleaseDetails
              key={selectedName}
              name={selectedName}
              releasing={releasingName === selectedName}
              selectedVersion={searchParams.get('version') ?? undefined}
              selectedPath={searchParams.get('file') ?? undefined}
              onReleasingChange={(releasing) => setReleasingName(releasing ? selectedName : undefined)}
              onReleased={handleReleased}
              onVersionSelected={(version) => handleSelected({ name: selectedName, version })}
              onFileSelected={(version, file) => handleSelected({ name: selectedName, version, file })}
            />
          )}
          <Spacer shrinks={false} />
        </>
      )}
    </ScrollablePageWrapper>
  );
};

export default ReleasesPage;
