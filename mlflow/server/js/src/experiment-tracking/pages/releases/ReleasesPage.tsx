/**
 * Releases page: downloads, release list, version list, file list and preview, release creation, release
 * details, then page state.
 * A release is a package of files for embedded devices; each version is immutable and downloads as one zip.
 * Text roles, column widths and icon buttons come from DeeplorePageUi, shared with the Datasets page.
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
  Identifier,
  KeyButton,
  Numeric,
  TableBlock,
  Timestamp,
  getErrorMessage,
  getFixedColumn,
  getFlexColumn,
  getRowStyle,
} from '../shared/DeeplorePageUi';
import { ReleasePublishPanel } from './ReleasePublishPanel';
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

// ===== Version list =====

// Release time and the last column line up with the release list above.
const VERSION_COLUMNS = {
  version: getFixedColumn(COLUMN_WIDTHS.version),
  changelog: getFlexColumn(),
  time: getFixedColumn(COLUMN_WIDTHS.time),
  archive: getFixedColumn(COLUMN_WIDTHS.end, 'right'),
};

const ReleaseVersionsTable = ({
  versions,
  selectedVersion,
  onSelect,
}: {
  versions: ReleaseVersion[];
  selectedVersion?: string;
  onSelect: (version: string) => void;
}) => {
  const { theme } = useDesignSystemTheme();
  return (
    <TableBlock>
      <Table aria-label="Versions" css={{ minWidth: 560 }}>
        <TableRow isHeader>
          <TableHeader componentId="mlflow.releases.versions.version" {...VERSION_COLUMNS.version}>
            Version
          </TableHeader>
          <TableHeader componentId="mlflow.releases.versions.changelog" {...VERSION_COLUMNS.changelog}>
            Changelog
          </TableHeader>
          <TableHeader componentId="mlflow.releases.versions.time" {...VERSION_COLUMNS.time}>
            Release time
          </TableHeader>
          <TableHeader componentId="mlflow.releases.versions.archive" {...VERSION_COLUMNS.archive}>
            Zip
          </TableHeader>
        </TableRow>
        {versions.map((version) => (
          <TableRow
            key={version.version}
            onClick={() => onSelect(version.version)}
            css={getRowStyle(version.version === selectedVersion, theme.colors.actionDefaultBackgroundHover)}
          >
            <TableCell {...VERSION_COLUMNS.version}>
              <KeyButton
                componentId="mlflow.releases.versions.select"
                label={version.version}
                selected={version.version === selectedVersion}
                onSelect={() => onSelect(version.version)}
              />
            </TableCell>
            <TableCell {...VERSION_COLUMNS.changelog}>{version.changelog}</TableCell>
            <TableCell {...VERSION_COLUMNS.time}>
              <Timestamp ms={version.release_time} />
            </TableCell>
            <TableCell {...VERSION_COLUMNS.archive}>
              <DownloadActions url={version.download_url} what={`${version.name}-${version.version}.zip`} />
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

/** Name a new release; its first version is then published through the form. */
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
    ? `Release ${name} already exists; publish a new version of it instead.`
    : undefined;
  return (
    <Modal
      componentId="mlflow.releases.create"
      visible
      title="New release"
      okText="Continue"
      cancelText="Cancel"
      okButtonProps={{ disabled: !name || Boolean(error) }}
      onCancel={onClose}
      onOk={() => onCreate(name)}
    >
      <div css={{ display: 'flex', flexDirection: 'column', gap: theme.spacing.sm }}>
        <Typography.Hint>
          A release is a package of files published together, for example one on-device model with its metadata. The
          name is permanent; the release exists once its v1.0 is published.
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
  selectedVersion,
  selectedPath,
  onVersionSelected,
  onFileSelected,
  onPublish,
}: {
  name: string;
  selectedVersion?: string;
  selectedPath?: string;
  onVersionSelected: (version: string) => void;
  onFileSelected: (version: string, path: string) => void;
  onPublish: () => void;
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
    { ...QUERY_OPTIONS, enabled: Boolean(shownVersion) },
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
            componentId="mlflow.releases.publish.open"
            type="primary"
            disabled={!listing.data}
            onClick={onPublish}
          >
            Publish new version
          </Button>
        }
      />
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
        <ReleaseVersionsTable versions={versions} selectedVersion={shownVersion} onSelect={onVersionSelected} />
      )}
      {shownVersion && (
        <>
          <BlockHeader title={`Files of ${name} ${shownVersion}`} />
          {detail.error ? (
            <Alert
              componentId="mlflow.releases.files.error"
              type="error"
              closable={false}
              message="Unable to load files"
              description={getErrorMessage(detail.error)}
            />
          ) : detail.isLoading || !detail.data ? (
            <div role="status">
              <Spinner size="small" /> Loading files...
            </div>
          ) : (
            <>
              <Field label="Changelog">
                <span css={{ whiteSpace: 'pre-wrap' }}>{detail.data.changelog}</span>
              </Field>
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
    </section>
  );
};

// ===== Page =====

/** List releases, their versions and files, and publish new versions. */
const ReleasesPage = () => {
  const queryClient = useQueryClient();
  const [notifications, notificationHolder] = useLegacyNotification();
  const [searchParams, setSearchParams] = useSearchParams();
  const [creating, setCreating] = useState(false);
  const [publishingName, setPublishingName] = useState<string>();
  const [refreshing, setRefreshing] = useState(false);
  const releases = useQuery(['deeplore-releases'], fetchReleases, QUERY_OPTIONS);
  const listed = releases.data ?? [];
  const selectedName = searchParams.get('name') ?? listed[0]?.name;
  const selected = listed.find((release) => release.name === selectedName);

  const handleSelected = (params: { name: string; version?: string; file?: string }) => {
    setPublishingName(undefined);
    setSearchParams(Object.fromEntries(Object.entries(params).filter(([, value]) => value)) as Record<string, string>);
  };
  const handlePublished = async (version: ReleaseVersion) => {
    setPublishingName(undefined);
    await Promise.all([
      queryClient.invalidateQueries(['deeplore-releases']),
      queryClient.invalidateQueries(['deeplore-release-versions', version.name]),
    ]);
    setSearchParams({ name: version.name, version: version.version });
    // A notification, unlike an inline alert, does not push the page down.
    notifications.success({ message: `Published ${version.name} ${version.version}.` });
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
              New release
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
            setPublishingName(name);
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
              selectedName={publishingName ?? selected?.name}
              onSelect={(name) => handleSelected({ name })}
            />
          ) : (
            <Typography.Hint>No releases yet. Create one with New release.</Typography.Hint>
          )}
          <Spacer shrinks={false} />
          {publishingName ? (
            <ReleasePublishPanel
              key={publishingName}
              name={publishingName}
              onPublished={handlePublished}
              onCancel={() => setPublishingName(undefined)}
            />
          ) : (
            selected && (
              <ReleaseDetails
                key={selected.name}
                name={selected.name}
                selectedVersion={searchParams.get('version') ?? undefined}
                selectedPath={searchParams.get('file') ?? undefined}
                onVersionSelected={(version) => handleSelected({ name: selected.name, version })}
                onFileSelected={(version, file) => handleSelected({ name: selected.name, version, file })}
                onPublish={() => setPublishingName(selected.name)}
              />
            )
          )}
          <Spacer shrinks={false} />
        </>
      )}
    </ScrollablePageWrapper>
  );
};

export default ReleasesPage;
