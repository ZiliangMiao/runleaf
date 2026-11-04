/**
 * Releases page: shared presentation, release list, version list, file list and preview, release creation,
 * release details, then page state.
 * A release is a package of files for embedded devices; each version is immutable and downloads as one zip.
 * Naming: handle* responds to interactions; get* reads a display value.
 */
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Button,
  DownloadIcon,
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
} from '@databricks/design-system';
import { ScrollablePageWrapper } from '../../../common/components/ScrollablePageWrapper';
import { getReleaseArtifactRunUuid } from '../../../common/utils/ArtifactUtils';
import { useSearchParams } from '../../../common/utils/RoutingUtils';
import Utils from '../../../common/utils/Utils';
import { CopyButton } from '../../../shared/building_blocks/CopyButton';
import ShowArtifactPage from '../../components/artifact-view-components/ShowArtifactPage';
import { getErrorMessage } from '../datasets/DatasetReleasePanel';
import { ReleasePublishPanel } from './ReleasePublishPanel';
import {
  RELEASE_NAME_PATTERN,
  fetchReleaseVersion,
  fetchReleaseVersions,
  getSizeLabel,
  fetchReleases,
  type ReleaseFile,
  type ReleaseSummary,
  type ReleaseVersion,
} from './releasesApi';

// ===== Shared presentation =====

const QUERY_OPTIONS = { refetchOnWindowFocus: false, retry: false } as const;

/** The design-system table fills its parent's height; a block parent lets it size to its rows. */
const TableBlock = ({ children }: { children: React.ReactNode }) => (
  <div css={{ minWidth: 0, overflowX: 'auto' }}>{children}</div>
);

/** Download a stored file and copy its login-free URL, e.g. for wget. */
const DownloadActions = ({ url, what }: { url: string | null; what: string }) => {
  const { theme } = useDesignSystemTheme();
  if (!url) {
    return <Typography.Hint title="The artifact root is not served over HTTP">No URL</Typography.Hint>;
  }
  return (
    <div
      css={{ display: 'flex', gap: theme.spacing.xs }}
      onClick={(event) => event.stopPropagation()}
      role="presentation"
    >
      <Button
        componentId="mlflow.releases.download"
        size="small"
        icon={<DownloadIcon />}
        href={url}
        aria-label={`Download ${what}`}
      >
        Download
      </Button>
      <CopyButton
        componentId="mlflow.releases.copy_url"
        copyText={url}
        size="small"
        type={undefined}
        aria-label={`Copy the download URL of ${what}`}
      />
    </div>
  );
};

const getRowStyle = (selected: boolean, background: string) => ({
  cursor: 'pointer',
  background: selected ? background : undefined,
});

// ===== Release list =====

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
      <Table aria-label="Releases" css={{ minWidth: 480 }}>
        <TableRow isHeader>
          {['Release', 'Latest version', 'Release time', 'Versions'].map((title) => (
            <TableHeader componentId="mlflow.releases.list.header" key={title}>
              {title}
            </TableHeader>
          ))}
        </TableRow>
        {releases.map((release) => (
          <TableRow
            key={release.name}
            onClick={() => onSelect(release.name)}
            css={getRowStyle(release.name === selectedName, theme.colors.actionDefaultBackgroundHover)}
          >
            <TableCell>
              <Button
                componentId="mlflow.releases.list.name"
                type="link"
                aria-pressed={release.name === selectedName}
                onClick={(event) => {
                  event.stopPropagation();
                  onSelect(release.name);
                }}
                css={{ padding: 0, height: 'auto', fontWeight: release.name === selectedName ? 600 : 400 }}
              >
                {release.name}
              </Button>
            </TableCell>
            <TableCell>{release.latest.version}</TableCell>
            <TableCell>{Utils.formatTimestamp(release.latest.release_time)}</TableCell>
            <TableCell>{release.version_count}</TableCell>
          </TableRow>
        ))}
      </Table>
    </TableBlock>
  );
};

// ===== Version list =====

const VERSION_COLUMNS = { version: '0 0 96px', changelog: '2 1 280px', time: '0 0 170px', archive: '0 0 200px' };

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
      <Table aria-label="Versions" css={{ minWidth: 640 }}>
        <TableRow isHeader>
          <TableHeader componentId="mlflow.releases.versions.version" css={{ flex: VERSION_COLUMNS.version }}>
            Version
          </TableHeader>
          <TableHeader componentId="mlflow.releases.versions.changelog" css={{ flex: VERSION_COLUMNS.changelog }}>
            Changelog
          </TableHeader>
          <TableHeader componentId="mlflow.releases.versions.time" css={{ flex: VERSION_COLUMNS.time }}>
            Release time
          </TableHeader>
          <TableHeader componentId="mlflow.releases.versions.archive" css={{ flex: VERSION_COLUMNS.archive }}>
            Zip archive
          </TableHeader>
        </TableRow>
        {versions.map((version) => (
          <TableRow
            key={version.version}
            onClick={() => onSelect(version.version)}
            css={getRowStyle(version.version === selectedVersion, theme.colors.actionDefaultBackgroundHover)}
          >
            <TableCell css={{ flex: VERSION_COLUMNS.version }}>
              <Button
                componentId="mlflow.releases.versions.select"
                type="link"
                aria-pressed={version.version === selectedVersion}
                onClick={(event) => {
                  event.stopPropagation();
                  onSelect(version.version);
                }}
                css={{ padding: 0, height: 'auto', fontWeight: version.version === selectedVersion ? 600 : 400 }}
              >
                {version.version}
              </Button>
            </TableCell>
            <TableCell
              css={{ flex: VERSION_COLUMNS.changelog, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}
              multiline
            >
              {version.changelog}
            </TableCell>
            <TableCell css={{ flex: VERSION_COLUMNS.time }}>{Utils.formatTimestamp(version.release_time)}</TableCell>
            <TableCell css={{ flex: VERSION_COLUMNS.archive }}>
              <DownloadActions url={version.download_url} what={`${version.name}-${version.version}.zip`} />
            </TableCell>
          </TableRow>
        ))}
      </Table>
    </TableBlock>
  );
};

// ===== File list and preview =====

const FILE_COLUMNS = { path: '1 1 220px', md5: '0 0 290px', size: '0 0 90px', source: '2 1 280px', file: '0 0 200px' };

const ReleaseFilesTable = ({
  files,
  selectedPath,
  onSelect,
}: {
  files: ReleaseFile[];
  selectedPath?: string;
  onSelect: (path: string) => void;
}) => {
  const { theme } = useDesignSystemTheme();
  return (
    <TableBlock>
      <Table aria-label="Files" css={{ minWidth: 960 }}>
        <TableRow isHeader>
          <TableHeader componentId="mlflow.releases.files.path" css={{ flex: FILE_COLUMNS.path }}>
            Path
          </TableHeader>
          <TableHeader componentId="mlflow.releases.files.md5" css={{ flex: FILE_COLUMNS.md5 }}>
            MD5
          </TableHeader>
          <TableHeader componentId="mlflow.releases.files.size" css={{ flex: FILE_COLUMNS.size }}>
            Size
          </TableHeader>
          <TableHeader componentId="mlflow.releases.files.source" css={{ flex: FILE_COLUMNS.source }}>
            Source
          </TableHeader>
          <TableHeader componentId="mlflow.releases.files.file" css={{ flex: FILE_COLUMNS.file }}>
            File
          </TableHeader>
        </TableRow>
        {files.map((file) => (
          <TableRow
            key={file.path}
            onClick={() => onSelect(file.path)}
            css={getRowStyle(file.path === selectedPath, theme.colors.actionDefaultBackgroundHover)}
          >
            <TableCell css={{ flex: FILE_COLUMNS.path }} multiline>
              <Button
                componentId="mlflow.releases.files.select"
                type="link"
                aria-pressed={file.path === selectedPath}
                onClick={(event) => {
                  event.stopPropagation();
                  onSelect(file.path);
                }}
                css={{ padding: 0, height: 'auto', textAlign: 'left', whiteSpace: 'normal', overflowWrap: 'anywhere' }}
              >
                {file.path}
              </Button>
            </TableCell>
            <TableCell css={{ flex: FILE_COLUMNS.md5 }}>
              <code>{file.md5}</code>
            </TableCell>
            <TableCell css={{ flex: FILE_COLUMNS.size }}>{getSizeLabel(file.size)}</TableCell>
            <TableCell css={{ flex: FILE_COLUMNS.source }} multiline>
              <a
                href={file.source}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(event) => event.stopPropagation()}
                css={{ overflowWrap: 'anywhere' }}
              >
                {file.source}
              </a>
            </TableCell>
            <TableCell css={{ flex: FILE_COLUMNS.file }}>
              <DownloadActions url={file.url} what={file.path} />
            </TableCell>
          </TableRow>
        ))}
      </Table>
    </TableBlock>
  );
};

/** Preview one stored file with the run artifact viewers, which read it through the release file endpoint. */
const ReleaseFilePreview = ({ version, file }: { version: ReleaseVersion; file: ReleaseFile }) => {
  const { theme } = useDesignSystemTheme();
  return (
    <section
      aria-label={`Preview of ${file.path}`}
      css={{
        display: 'flex',
        flexDirection: 'column',
        minHeight: 480,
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
      <Typography.Hint>
        A release is a package of files published together, for example one on-device model with its metadata. The name
        is permanent; the release exists once its v1.0 is published.
      </Typography.Hint>
      <label htmlFor="release-create-name" css={{ display: 'block', marginBottom: 4, marginTop: theme.spacing.md }}>
        Name
      </label>
      <Input
        id="release-create-name"
        componentId="mlflow.releases.create.name"
        aria-label="Name"
        placeholder="e.g. deepdet"
        value={name}
        onChange={(event) => setName(event.target.value.trim())}
        validationState={error ? 'error' : undefined}
      />
      {error && (
        <Typography.Text color="error" css={{ display: 'block', marginTop: theme.spacing.xs }}>
          {error}
        </Typography.Text>
      )}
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
  const files = detail.data?.files ?? [];
  const selectedFile = files.find((file) => file.path === selectedPath);

  return (
    <section
      aria-label={`Release ${name}`}
      css={{ display: 'flex', flexDirection: 'column', gap: theme.spacing.md, minWidth: 0 }}
    >
      <div css={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: theme.spacing.md }}>
        <Typography.Title level={3} withoutMargins>
          {name}
        </Typography.Title>
        <Button componentId="mlflow.releases.publish.open" type="primary" disabled={!listing.data} onClick={onPublish}>
          Publish new version
        </Button>
      </div>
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
          <Typography.Title level={4} withoutMargins>
            Files of {name} {shownVersion}
          </Typography.Title>
          {detail.error ? (
            <Alert
              componentId="mlflow.releases.files.error"
              type="error"
              closable={false}
              message="Unable to load files"
              description={getErrorMessage(detail.error)}
            />
          ) : detail.isLoading ? (
            <div role="status">
              <Spinner size="small" /> Loading files...
            </div>
          ) : (
            <>
              <Typography.Hint>
                The zip archive holds these files and manifest.json under {name}/{shownVersion}/. Select a file to
                preview it.
              </Typography.Hint>
              <ReleaseFilesTable
                files={files}
                selectedPath={selectedFile?.path}
                onSelect={(path) => onFileSelected(shownVersion, path)}
              />
            </>
          )}
          {detail.data && selectedFile && <ReleaseFilePreview version={detail.data} file={selectedFile} />}
        </>
      )}
    </section>
  );
};

// ===== Page =====

/** List releases, their versions and files, and publish new versions. */
const ReleasesPage = () => {
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const [creating, setCreating] = useState(false);
  const [publishingName, setPublishingName] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [refreshing, setRefreshing] = useState(false);
  const releases = useQuery(['deeplore-releases'], fetchReleases, QUERY_OPTIONS);
  const listed = releases.data ?? [];
  const selectedName = searchParams.get('name') ?? listed[0]?.name;
  const selected = listed.find((release) => release.name === selectedName);

  const handleSelected = (params: { name: string; version?: string; file?: string }) => {
    setPublishingName(undefined);
    setNotice(undefined);
    setSearchParams(Object.fromEntries(Object.entries(params).filter(([, value]) => value)) as Record<string, string>);
  };
  const handlePublished = async (version: ReleaseVersion) => {
    setPublishingName(undefined);
    await Promise.all([
      queryClient.invalidateQueries(['deeplore-releases']),
      queryClient.invalidateQueries(['deeplore-release-versions', version.name]),
    ]);
    setSearchParams({ name: version.name, version: version.version });
    setNotice(`Published ${version.name} ${version.version}.`);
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
            setNotice(undefined);
            setPublishingName(name);
          }}
        />
      )}
      <Spacer shrinks={false} />
      {notice && (
        <>
          <Alert
            componentId="mlflow.releases.published"
            type="info"
            closable
            onClose={() => setNotice(undefined)}
            message={notice}
          />
          <Spacer shrinks={false} />
        </>
      )}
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
                onPublish={() => {
                  setNotice(undefined);
                  setPublishingName(selected.name);
                }}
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
