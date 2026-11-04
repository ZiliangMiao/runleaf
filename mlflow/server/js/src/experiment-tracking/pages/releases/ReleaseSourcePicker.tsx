/**
 * Release source picker: the lazily listed source tree, the MLflow and GitLab choosers, then the picker modal.
 * Files come only from MLflow run artifacts or GitLab commits, so every released file traces back to its source.
 * The modal keeps a fixed height: the tree and the selection scroll inside their own areas.
 * Naming: handle* responds to interactions; get* derives a display value.
 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Checkbox,
  ChevronDownIcon,
  ChevronRightIcon,
  FileIcon,
  FolderIcon,
  LegacySelect,
  Modal,
  SegmentedControlButton,
  SegmentedControlGroup,
  Spinner,
  Tag,
  Typography,
  useDesignSystemTheme,
} from '@databricks/design-system';
import { fetchProjects } from '../../components/projects/projectsApi';
import { getErrorMessage } from '../shared/DeeplorePageUi';
import {
  fetchGitlabCommits,
  fetchGitlabRepos,
  fetchGitlabTree,
  fetchProjectRuns,
  fetchRunArtifacts,
  type SourceEntry,
  type SourceRun,
} from './releasesApi';

// ===== Source tree =====

interface SourceTreeProps {
  // Identifies one tree: a run, or a repository at one commit.
  treeKey: string[];
  listDir: (dir: string) => Promise<SourceEntry[]>;
  selected: Map<string, SourceEntry>;
  onToggle: (entry: SourceEntry) => void;
}

const QUERY_OPTIONS = { refetchOnWindowFocus: false, retry: false } as const;

/** One directory, listed only once it is shown. */
const SourceTreeLevel = ({ dir, depth, ...tree }: SourceTreeProps & { dir: string; depth: number }) => {
  const { theme } = useDesignSystemTheme();
  const listing = useQuery(['deeplore-release-source', ...tree.treeKey, dir], () => tree.listDir(dir), QUERY_OPTIONS);
  const indent = { paddingLeft: depth * theme.spacing.lg };
  if (listing.isLoading) {
    return (
      <div role="status" css={indent}>
        <Spinner size="small" /> Loading...
      </div>
    );
  }
  if (listing.error) {
    return (
      <Alert
        componentId="mlflow.releases.source.list_error"
        type="error"
        closable={false}
        message="Unable to list the directory"
        description={getErrorMessage(listing.error)}
      />
    );
  }
  if (!listing.data?.length) {
    return <Typography.Hint css={indent}>Empty directory</Typography.Hint>;
  }
  return (
    <>
      {listing.data.map((entry) => (
        <SourceTreeNode key={entry.path} entry={entry} depth={depth} {...tree} />
      ))}
    </>
  );
};

const SourceTreeNode = ({ entry, depth, ...tree }: SourceTreeProps & { entry: SourceEntry; depth: number }) => {
  const { theme } = useDesignSystemTheme();
  const [expanded, setExpanded] = useState(false);
  return (
    <>
      <div
        css={{
          display: 'flex',
          alignItems: 'center',
          gap: theme.spacing.xs,
          minHeight: 28,
          paddingLeft: depth * theme.spacing.lg,
        }}
      >
        {entry.isDir ? (
          <Button
            componentId="mlflow.releases.source.expand"
            size="small"
            type="tertiary"
            icon={expanded ? <ChevronDownIcon /> : <ChevronRightIcon />}
            aria-label={`${expanded ? 'Collapse' : 'Expand'} ${entry.name}`}
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          />
        ) : (
          <span css={{ width: 24, flexShrink: 0 }} />
        )}
        <Checkbox
          componentId="mlflow.releases.source.select"
          isChecked={tree.selected.has(entry.source)}
          onChange={() => tree.onToggle(entry)}
        >
          <span css={{ display: 'inline-flex', alignItems: 'center', gap: theme.spacing.xs }}>
            {entry.isDir ? <FolderIcon /> : <FileIcon />}
            {entry.name}
          </span>
        </Checkbox>
      </div>
      {expanded && <SourceTreeLevel dir={entry.path} depth={depth + 1} {...tree} />}
    </>
  );
};

// ===== Choosers =====

type ChooserProps = Pick<SourceTreeProps, 'selected' | 'onToggle'>;

const getRunLabel = (run: SourceRun) => `${run.runNum ?? 'no run number'} · ${run.runName} (${run.experimentName})`;

const ChooserRow = ({ children }: { children: React.ReactNode }) => {
  const { theme } = useDesignSystemTheme();
  return <div css={{ display: 'flex', flexWrap: 'wrap', gap: theme.spacing.sm }}>{children}</div>;
};

const ChooserError = ({ message, error }: { message: string; error: unknown }) => (
  <Alert
    componentId="mlflow.releases.source.error"
    type="error"
    closable={false}
    message={message}
    description={getErrorMessage(error)}
  />
);

/** Pick a project, then one of its runs by run number, then files of the run's artifact tree. */
const MlflowSourceChooser = ({ selected, onToggle }: ChooserProps) => {
  const { theme } = useDesignSystemTheme();
  const [project, setProject] = useState<string>();
  const [runId, setRunId] = useState<string>();
  const projects = useQuery(['deeplore-projects'], fetchProjects, QUERY_OPTIONS);
  const runs = useQuery(['deeplore-release-source-runs', project], () => fetchProjectRuns(project as string), {
    ...QUERY_OPTIONS,
    enabled: Boolean(project),
  });
  const run = runs.data?.find((candidate) => candidate.runId === runId);
  return (
    <div css={{ display: 'flex', flexDirection: 'column', gap: theme.spacing.sm }}>
      <ChooserRow>
        <LegacySelect
          aria-label="Project"
          placeholder="Select a project"
          value={project}
          options={(projects.data ?? []).map((candidate) => ({ value: candidate.name, label: candidate.name }))}
          onChange={(value: string) => {
            setProject(value);
            setRunId(undefined);
          }}
          loading={projects.isLoading}
          css={{ width: 200, maxWidth: '100%' }}
        />
        <LegacySelect
          aria-label="Run"
          placeholder={project ? 'Select a run' : 'Select a project first'}
          value={runId}
          options={(runs.data ?? []).map((candidate) => ({ value: candidate.runId, label: getRunLabel(candidate) }))}
          onChange={(value: string) => setRunId(value)}
          optionFilterProp="label"
          dangerouslySetAntdProps={{ showSearch: true }}
          disabled={!project}
          loading={runs.isFetching}
          css={{ flex: '1 1 320px', minWidth: 0 }}
        />
      </ChooserRow>
      {projects.error && <ChooserError message="Unable to load projects" error={projects.error} />}
      {runs.error && <ChooserError message="Unable to load runs" error={runs.error} />}
      {runs.data?.length === 0 && <Typography.Hint>The project has no runs.</Typography.Hint>}
      {run && (
        <SourceTreeLevel
          key={run.runId}
          treeKey={['mlflow', run.runId]}
          listDir={(dir) => fetchRunArtifacts(run, dir)}
          dir=""
          depth={0}
          selected={selected}
          onToggle={onToggle}
        />
      )}
    </div>
  );
};

/** Pick a repository, then a commit of its default branch (the latest by default), then files of its tree. */
const GitlabSourceChooser = ({ selected, onToggle }: ChooserProps) => {
  const { theme } = useDesignSystemTheme();
  const [repo, setRepo] = useState<string>();
  const [commitId, setCommitId] = useState<string>();
  const repos = useQuery(['deeplore-gitlab-repos'], fetchGitlabRepos, QUERY_OPTIONS);
  const commits = useQuery(['deeplore-gitlab-commits', repo], () => fetchGitlabCommits(repo as string), {
    ...QUERY_OPTIONS,
    enabled: Boolean(repo),
  });
  const commit = commitId ?? commits.data?.commits[0]?.id;
  return (
    <div css={{ display: 'flex', flexDirection: 'column', gap: theme.spacing.sm }}>
      <ChooserRow>
        <LegacySelect
          aria-label="Repository"
          placeholder="Select a repository"
          value={repo}
          options={(repos.data ?? []).map((candidate) => ({ value: candidate.path, label: candidate.path }))}
          onChange={(value: string) => {
            setRepo(value);
            setCommitId(undefined);
          }}
          optionFilterProp="label"
          dangerouslySetAntdProps={{ showSearch: true }}
          loading={repos.isLoading}
          css={{ width: 280, maxWidth: '100%' }}
        />
        <LegacySelect
          aria-label="Commit"
          placeholder={repo ? 'Select a commit' : 'Select a repository first'}
          value={commit}
          options={(commits.data?.commits ?? []).map((candidate) => ({
            value: candidate.id,
            label: `${candidate.short_id} · ${candidate.title} · ${candidate.committed_date.slice(0, 10)}`,
          }))}
          onChange={(value: string) => setCommitId(value)}
          disabled={!repo}
          loading={commits.isFetching}
          css={{ flex: '1 1 320px', minWidth: 0 }}
        />
      </ChooserRow>
      {commits.data && (
        <Typography.Hint>
          Commits of the default branch {commits.data.default_branch}; the latest is selected by default.
        </Typography.Hint>
      )}
      {repos.error && <ChooserError message="Unable to load repositories" error={repos.error} />}
      {commits.error && <ChooserError message="Unable to load commits" error={commits.error} />}
      {repo && commit && (
        <SourceTreeLevel
          key={`${repo}@${commit}`}
          treeKey={['gitlab', repo, commit]}
          listDir={(dir) => fetchGitlabTree(repo, commit, dir)}
          dir=""
          depth={0}
          selected={selected}
          onToggle={onToggle}
        />
      )}
    </div>
  );
};

// ===== Picker =====

type SourceOrigin = 'mlflow' | 'gitlab';

/** Choose files and directories from MLflow runs and GitLab commits; selections survive switching origin. */
export const ReleaseSourcePicker = ({
  onClose,
  onAdd,
}: {
  onClose: () => void;
  onAdd: (entries: SourceEntry[]) => void;
}) => {
  const { theme } = useDesignSystemTheme();
  const [origin, setOrigin] = useState<SourceOrigin>('mlflow');
  // GitLab is asked only once its tab opens, so a server without GitLab settings stays quiet.
  const [gitlabOpened, setGitlabOpened] = useState(false);
  const [selected, setSelected] = useState<Map<string, SourceEntry>>(() => new Map());
  const handleToggle = (entry: SourceEntry) =>
    setSelected((current) => {
      const next = new Map(current);
      if (!next.delete(entry.source)) {
        next.set(entry.source, entry);
      }
      return next;
    });
  return (
    <Modal
      componentId="mlflow.releases.source"
      visible
      size="wide"
      title="Add files"
      okText={selected.size ? `Add ${selected.size}` : 'Add'}
      cancelText="Cancel"
      okButtonProps={{ disabled: selected.size === 0 }}
      onCancel={onClose}
      onOk={() => onAdd([...selected.values()])}
    >
      <div css={{ display: 'flex', flexDirection: 'column', gap: theme.spacing.md }}>
        <Typography.Hint>
          Select files or directories of an MLflow run or a GitLab commit; a directory adds every file below it. Local
          files cannot be released, so every file traces back to its source.
        </Typography.Hint>
        <SegmentedControlGroup
          componentId="mlflow.releases.source.origin"
          name="release-source-origin"
          value={origin}
          onChange={({ target }) => {
            setOrigin(target.value as SourceOrigin);
            setGitlabOpened((opened) => opened || target.value === 'gitlab');
          }}
        >
          <SegmentedControlButton value="mlflow">MLflow</SegmentedControlButton>
          <SegmentedControlButton value="gitlab">GitLab</SegmentedControlButton>
        </SegmentedControlGroup>
        <div css={{ height: 400, overflowY: 'auto' }}>
          {/* Both stay mounted so switching keeps each chooser's run or commit. */}
          <div css={{ display: origin === 'mlflow' ? 'block' : 'none' }}>
            <MlflowSourceChooser selected={selected} onToggle={handleToggle} />
          </div>
          <div css={{ display: origin === 'gitlab' ? 'block' : 'none' }}>
            {gitlabOpened && <GitlabSourceChooser selected={selected} onToggle={handleToggle} />}
          </div>
        </div>
        <div
          aria-label="Selected sources"
          css={{
            display: 'flex',
            flexWrap: 'wrap',
            alignContent: 'flex-start',
            gap: theme.spacing.xs,
            height: 56,
            overflowY: 'auto',
          }}
        >
          {selected.size === 0 && <Typography.Hint>Nothing selected yet.</Typography.Hint>}
          {[...selected.values()].map((entry) => (
            <Tag
              key={entry.source}
              componentId="mlflow.releases.source.selected"
              closable
              onClose={() => handleToggle(entry)}
              title={entry.source}
              css={{ margin: 0 }}
            >
              {entry.isDir ? `${entry.name}/` : entry.name}
            </Tag>
          ))}
        </div>
      </div>
    </Modal>
  );
};
