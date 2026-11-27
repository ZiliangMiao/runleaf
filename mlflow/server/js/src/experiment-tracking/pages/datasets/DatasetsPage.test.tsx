import userEvent from '@testing-library/user-event';
import { renderWithIntl, screen, within } from '../../../common/utils/TestUtils.react18';
import { QueryClient, QueryClientProvider } from '../../../common/utils/reactQueryHooks';
import { TestRouter, testRoute } from '../../../common/utils/RoutingTestUtils';
import { DesignSystemProvider } from '@databricks/design-system';
import DatasetsPage from './DatasetsPage';
import {
  archiveDataset,
  fetchDatasetRelease,
  fetchDatasetReleases,
  fetchDatasetVersions,
  fetchDatasets,
  type DatasetSummary,
  type DatasetVersion,
  type ReleaseJob,
} from './datasetsApi';

jest.mock('./datasetsApi', () => ({
  ...jest.requireActual('./datasetsApi'),
  fetchDatasets: jest.fn(),
  fetchDatasetsWithArchived: jest.fn(),
  fetchDatasetVersions: jest.fn(),
  fetchDatasetReleases: jest.fn(),
  fetchDatasetRelease: jest.fn(),
  archiveDataset: jest.fn(),
}));

const COMMIT = '0123456789abcdef0123456789abcdef01234567';
const changelog: Record<string, string>[] = [
  { 'v0.9.0': 'hand-made set before MLflow releases' },
  { 'v1.0.0': 'initial background benchmark' },
];
const metadata = {
  name: 'fulldive-bg',
  source: 'https://example.com/fulldive',
  version: 'v1.0.0',
  metrics: ['ap_50'],
  hashes: { train: 'a'.repeat(32), val: null, test: 'c'.repeat(32) },
  changelog,
};
const release: DatasetVersion = {
  name: 'fulldive-bg',
  version: 'v1.0.0',
  change: 'initial background benchmark',
  hashes: metadata.hashes,
  metadata,
  stats: null,
  git_repo: '/data/Projects/deepdet-dataset',
  git_tag: 'fulldive-bg-v1.0.0',
  git_commit: COMMIT,
  released_by: 'bld',
  created_at: Date.UTC(2026, 10, 1),
};
const dataset: DatasetSummary = {
  name: 'fulldive-bg',
  repo: '/data/Projects/deepdet-dataset',
  status: 'released',
  units: { assets: true, annotations: true, train: true, val: false, test: true },
  metadata,
  changelog,
  next_versions: ['v1.0.1', 'v1.1.0', 'v2.0.0'],
  unfinished_version: null,
  error: null,
  latest_release: release,
  release_count: 1,
};

// metadata.yaml already holds v1.1.0, which MLflow has not registered.
const committed: DatasetSummary = { ...dataset, next_versions: [], unfinished_version: 'v1.1.0' };
const job: ReleaseJob = {
  job_id: 'job-1',
  repo: dataset.repo as string,
  name: dataset.name,
  version: 'v1.1.0',
  change: 'add the hard frames',
  deletions: [],
  dry_run: false,
  status: 'running',
  steps: { '2': 'done', '3': 'done', '4': 'done', '5': 'done', '6': 'done', '7': 'running' },
  findings: [],
  log: '',
  error: null,
  created_at: Date.UTC(2026, 10, 26),
  updated_at: Date.UTC(2026, 10, 26),
};

const renderPage = () =>
  renderWithIntl(
    <DesignSystemProvider>
      <QueryClientProvider client={new QueryClient()}>
        <TestRouter initialEntries={['/datasets']} routes={[testRoute(<DatasetsPage />)]} />
      </QueryClientProvider>
    </DesignSystemProvider>,
  );

beforeEach(() => {
  jest.mocked(fetchDatasets).mockResolvedValue({ repos: [dataset.repo as string], datasets: [dataset] });
  jest.mocked(fetchDatasetVersions).mockResolvedValue([release]);
  jest.mocked(fetchDatasetReleases).mockResolvedValue([]);
});

describe('DatasetsPage', () => {
  test('splits the page into the dataset list, the versions and the selected version', async () => {
    renderPage();
    const list = await screen.findByRole('region', { name: 'All datasets' });
    const table = within(list).getByLabelText('Datasets');
    expect(within(table).getByRole('button', { name: 'fulldive-bg' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(table).getByText('released')).toBeInTheDocument();
    expect(within(table).getByText('/data/Projects/deepdet-dataset/data/fulldive-bg')).toBeInTheDocument();
    expect(within(table).getByTitle('Directory is missing')).toHaveTextContent('val');

    const versionsSection = screen.getByRole('region', { name: 'Versions of fulldive-bg' });
    const versions = await within(versionsSection).findByLabelText('Versions');
    const keys = within(versions).getAllByRole('button');
    expect(keys.map((key) => key.textContent)).toEqual(['v1.0.0', 'v0.9.0']);
    expect(keys[0]).toHaveAttribute('aria-pressed', 'true');
    expect(within(versions).getByText('No snapshot')).toBeInTheDocument();
    expect(within(versions).getByText('bld')).toBeInTheDocument();

    const version = screen.getByRole('region', { name: 'fulldive-bg v1.0.0' });
    const details = within(version).getByLabelText('Version details');
    const titles = within(details)
      .getAllByRole('row')
      .map((row) => within(row).getAllByRole('cell')[0].textContent);
    expect(titles).toEqual(['Git commit', 'Git tag', 'Source', 'Metrics', 'Train hash', 'Val hash', 'Test hash']);
    expect(within(details).getByTitle(COMMIT)).toBeInTheDocument();
    expect(within(details).getByText('fulldive-bg-v1.0.0')).toBeInTheDocument();
    expect(within(details).getByText('a'.repeat(32))).toBeInTheDocument();
    expect(within(details).getByText('null')).toBeInTheDocument();
    // The changelog, release time and releaser are in the versions table, not repeated here.
    expect(within(version).queryByText('initial background benchmark')).not.toBeInTheDocument();
    expect(within(version).queryByText('bld')).not.toBeInTheDocument();
    expect(screen.queryByText(/Read-only/)).not.toBeInTheDocument();
    // The release form stays closed until Release is pressed.
    expect(screen.queryByRole('region', { name: 'Release form' })).not.toBeInTheDocument();
  });

  test('a version known only from the changelog shows its change and no snapshot', async () => {
    renderPage();
    const versionsSection = await screen.findByRole('region', { name: 'Versions of fulldive-bg' });
    await userEvent.click(await within(versionsSection).findByRole('button', { name: 'v0.9.0' }));
    const version = await screen.findByRole('region', { name: 'fulldive-bg v0.9.0' });
    expect(
      within(version).getByText('Released before MLflow recorded releases; only its changelog is kept.'),
    ).toBeInTheDocument();
    expect(within(version).queryByText('hand-made set before MLflow releases')).not.toBeInTheDocument();
    expect(within(version).queryByLabelText('Version details')).not.toBeInTheDocument();
  });

  test('Release opens the release form in place of the versions, and Cancel closes it', async () => {
    renderPage();
    const versionsSection = await screen.findByRole('region', { name: 'Versions of fulldive-bg' });
    const open = within(versionsSection).getByRole('button', { name: 'Release' });
    await userEvent.click(open);
    const form = within(versionsSection).getByRole('region', { name: 'Release form' });
    expect(within(form).getByRole('heading', { name: 'Release a new version of fulldive-bg' })).toBeInTheDocument();
    expect(within(form).getByText('v1.0.1 (patch)')).toBeInTheDocument();
    expect(within(form).getByText('Describe the change to enable checks and releasing.')).toBeInTheDocument();
    expect(within(form).getByRole('button', { name: 'Release' })).toBeDisabled();
    expect(within(versionsSection).queryByLabelText('Versions')).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'fulldive-bg v1.0.0' })).not.toBeInTheDocument();
    expect(open).toBeDisabled();

    await userEvent.click(within(form).getByRole('button', { name: 'Cancel' }));
    expect(within(versionsSection).queryByRole('region', { name: 'Release form' })).not.toBeInTheDocument();
    expect(await within(versionsSection).findByLabelText('Versions')).toBeInTheDocument();
  });

  test('a failed archive is reported below the section bar, not beside its button', async () => {
    jest.mocked(archiveDataset).mockRejectedValue(new Error('job 1 (fulldive-bg v1.0.0) is still running'));
    renderPage();
    const versionsSection = await screen.findByRole('region', { name: 'Versions of fulldive-bg' });
    await userEvent.click(within(versionsSection).getByRole('button', { name: 'Archive' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Archive' }));
    expect(await within(versionsSection).findByText('Archive failed')).toBeInTheDocument();
    expect(within(versionsSection).getByText('job 1 (fulldive-bg v1.0.0) is still running')).toBeInTheDocument();
    // The bar is the closest element holding both the section title and its action.
    const heading = within(versionsSection).getByRole('heading', { name: 'Versions of fulldive-bg' });
    let bar = within(versionsSection).getByRole('button', { name: 'Archive' }).parentElement as HTMLElement;
    while (!bar.contains(heading)) {
      bar = bar.parentElement as HTMLElement;
    }
    expect(bar).not.toContainElement(within(versionsSection).getByText('Archive failed'));
  });

  test('a release still running is followed, not reported as committed but not registered', async () => {
    jest.mocked(fetchDatasets).mockResolvedValue({ repos: [dataset.repo as string], datasets: [committed] });
    jest.mocked(fetchDatasetReleases).mockResolvedValue([job]);
    jest.mocked(fetchDatasetRelease).mockResolvedValue(job);
    renderPage();
    const versionsSection = await screen.findByRole('region', { name: 'Versions of fulldive-bg' });
    const form = await within(versionsSection).findByRole('region', { name: 'Release form' });
    expect(await within(form).findByText('Release v1.1.0: In progress')).toBeInTheDocument();
    expect(
      within(form).getByText('A job is running. Wait for it to finish before starting another.'),
    ).toBeInTheDocument();
    expect(within(form).queryByText(/committed but not registered/)).not.toBeInTheDocument();

    await userEvent.click(within(form).getByRole('button', { name: 'Cancel' }));
    expect(
      await within(versionsSection).findByText('Release v1.1.0 is in progress; open Release to follow it.'),
    ).toBeInTheDocument();
    expect(within(versionsSection).queryByText(/committed but not registered/)).not.toBeInTheDocument();
  });

  test('a release that stopped short is reported as committed but not registered', async () => {
    jest.mocked(fetchDatasets).mockResolvedValue({ repos: [dataset.repo as string], datasets: [committed] });
    jest.mocked(fetchDatasetReleases).mockResolvedValue([{ ...job, status: 'failed', error: 'dvc push failed' }]);
    renderPage();
    const versionsSection = await screen.findByRole('region', { name: 'Versions of fulldive-bg' });
    const form = await within(versionsSection).findByRole('region', { name: 'Release form' });
    expect(await within(form).findByText('Release v1.1.0 is committed but not registered')).toBeInTheDocument();
    expect(within(form).getByRole('button', { name: 'Retry' })).toBeEnabled();

    await userEvent.click(within(form).getByRole('button', { name: 'Cancel' }));
    expect(
      await within(versionsSection).findByText(
        'Release v1.1.0 is committed but not registered; open Release to retry it.',
      ),
    ).toBeInTheDocument();
    expect(within(versionsSection).queryByText(/is in progress/)).not.toBeInTheDocument();
  });
});
