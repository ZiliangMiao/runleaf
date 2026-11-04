import userEvent from '@testing-library/user-event';
import {
  act,
  findAntdOptionContaining,
  fireEvent,
  renderWithIntl,
  screen,
  waitFor,
  within,
} from '../../../common/utils/TestUtils.react18';
import { QueryClient, QueryClientProvider } from '../../../common/utils/reactQueryHooks';
import { DesignSystemProvider } from '@databricks/design-system';
import { fetchProjects } from '../../components/projects/projectsApi';
import { ReleaseSourcePicker } from './ReleaseSourcePicker';
import {
  fetchGitlabCommits,
  fetchGitlabRepos,
  fetchGitlabTree,
  fetchProjectRuns,
  fetchRunArtifacts,
  type SourceEntry,
} from './releasesApi';

jest.mock('../../components/projects/projectsApi', () => ({
  ...jest.requireActual('../../components/projects/projectsApi'),
  fetchProjects: jest.fn(),
}));

jest.mock('./releasesApi', () => ({
  ...jest.requireActual('./releasesApi'),
  fetchProjectRuns: jest.fn(),
  fetchRunArtifacts: jest.fn(),
  fetchGitlabRepos: jest.fn(),
  fetchGitlabCommits: jest.fn(),
  fetchGitlabTree: jest.fn(),
}));

const RUN_URI = 'http://artifacts:5050/api/2.0/mlflow-artifacts/artifacts/14/run58/artifacts';
const COMMIT = '8baa0092'.padEnd(40, '1');
const GITLAB = 'https://gitlab.deeplore.cc/deeplore-ai/deeplore-taxon/-';

const run58 = {
  runId: 'run58',
  runNum: 'r58',
  runName: 'k40-bub',
  experimentName: 'deepdet-k40',
  artifactUri: RUN_URI,
};

const buildEntry = (path: string, isDir: boolean, source: string): SourceEntry => ({
  name: path.split('/').pop() as string,
  path,
  isDir,
  source,
});

const renderPicker = (onAdd = jest.fn()) => {
  renderWithIntl(
    <DesignSystemProvider>
      <QueryClientProvider client={new QueryClient()}>
        <ReleaseSourcePicker onClose={jest.fn()} onAdd={onAdd} />
      </QueryClientProvider>
    </DesignSystemProvider>,
  );
  return onAdd;
};

const chooseOption = async (label: string, option: string) => {
  await act(async () => {
    fireEvent.mouseDown(screen.getByRole('combobox', { name: label }));
  });
  const element = await findAntdOptionContaining(option);
  await act(async () => {
    fireEvent.click(element);
  });
};

beforeEach(() => {
  jest.mocked(fetchProjects).mockResolvedValue([{ name: 'deepdet', description: null, created_at: 0 }]);
  jest.mocked(fetchProjectRuns).mockResolvedValue([run58]);
  jest
    .mocked(fetchRunArtifacts)
    .mockImplementation(async (_run, dir) =>
      dir === ''
        ? [buildEntry('deployment', true, `${RUN_URI}/deployment`)]
        : [
            buildEntry('deployment/flexidag', true, `${RUN_URI}/deployment/flexidag`),
            buildEntry('deployment/flexibin0.bin', false, `${RUN_URI}/deployment/flexibin0.bin`),
          ],
    );
  jest
    .mocked(fetchGitlabRepos)
    .mockResolvedValue([{ path: 'deeplore-ai/deeplore-taxon', name: 'taxon', default_branch: 'main', web_url: null }]);
  jest.mocked(fetchGitlabCommits).mockResolvedValue({
    default_branch: 'main',
    commits: [
      {
        id: COMMIT,
        short_id: '8baa0092',
        title: 'Add HUD shapes',
        author_name: 'dev',
        committed_date: '2026-11-01T00:00:00Z',
      },
    ],
  });
  jest
    .mocked(fetchGitlabTree)
    .mockResolvedValue([
      buildEntry('data/images/group_hud', true, `${GITLAB}/tree/${COMMIT}/data/images/group_hud`),
      buildEntry('data/taxon/group.json', false, `${GITLAB}/blob/${COMMIT}/data/taxon/group.json`),
    ]);
});

describe('ReleaseSourcePicker', () => {
  test('selects files and directories of a run chosen by run number, then of a GitLab commit', async () => {
    const onAdd = renderPicker();
    expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled();

    await chooseOption('Project', 'deepdet');
    await chooseOption('Run', 'r58 · k40-bub (deepdet-k40)');
    expect(fetchProjectRuns).toHaveBeenCalledWith('deepdet');
    await userEvent.click(await screen.findByRole('button', { name: 'Expand deployment' }));
    await userEvent.click(await screen.findByRole('checkbox', { name: 'flexibin0.bin' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'flexidag' }));
    expect(fetchRunArtifacts).toHaveBeenCalledWith(run58, 'deployment');
    expect(fetchGitlabRepos).not.toHaveBeenCalled();

    await userEvent.click(screen.getByText('GitLab'));
    await chooseOption('Repository', 'deeplore-ai/deeplore-taxon');
    // The latest commit of the default branch is listed without choosing it.
    await userEvent.click(await screen.findByRole('checkbox', { name: 'group_hud' }));
    expect(fetchGitlabTree).toHaveBeenCalledWith('deeplore-ai/deeplore-taxon', COMMIT, '');

    const selected = screen.getByLabelText('Selected sources');
    expect(within(selected).getByText('flexidag/')).toBeInTheDocument();
    expect(within(selected).getByText('group_hud/')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Add 3' }));
    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(1));
    expect(jest.mocked(onAdd).mock.calls[0][0].map((entry: SourceEntry) => entry.source)).toEqual([
      `${RUN_URI}/deployment/flexibin0.bin`,
      `${RUN_URI}/deployment/flexidag`,
      `${GITLAB}/tree/${COMMIT}/data/images/group_hud`,
    ]);
  });

  test('reports a GitLab the server cannot reach', async () => {
    jest.mocked(fetchGitlabRepos).mockRejectedValue(new Error('GitLab sources need DEEPLORE_GITLAB_URL'));
    renderPicker();
    await userEvent.click(screen.getByText('GitLab'));
    expect(await screen.findByText('Unable to load repositories')).toBeInTheDocument();
    expect(screen.getByText('GitLab sources need DEEPLORE_GITLAB_URL')).toBeInTheDocument();
  });
});
