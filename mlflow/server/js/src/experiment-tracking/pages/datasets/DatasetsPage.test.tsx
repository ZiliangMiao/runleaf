import userEvent from '@testing-library/user-event';
import { renderWithIntl, screen, within } from '../../../common/utils/TestUtils.react18';
import { QueryClient, QueryClientProvider } from '../../../common/utils/reactQueryHooks';
import { TestRouter, testRoute } from '../../../common/utils/RoutingTestUtils';
import { DesignSystemProvider } from '@databricks/design-system';
import DatasetsPage from './DatasetsPage';
import {
  archiveDataset,
  fetchDatasetReleases,
  fetchDatasetVersions,
  fetchDatasets,
  type DatasetSummary,
  type DatasetVersion,
} from './datasetsApi';

jest.mock('./datasetsApi', () => ({
  ...jest.requireActual('./datasetsApi'),
  fetchDatasets: jest.fn(),
  fetchDatasetsWithArchived: jest.fn(),
  fetchDatasetVersions: jest.fn(),
  fetchDatasetReleases: jest.fn(),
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
  test('lists datasets, then the versions of the selected one and the newest version', async () => {
    renderPage();
    const table = await screen.findByLabelText('Datasets');
    expect(within(table).getByRole('button', { name: 'fulldive-bg' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(table).getByText('released')).toBeInTheDocument();
    expect(within(table).getByTitle('Directory is missing')).toHaveTextContent('val');

    const details = screen.getByRole('region', { name: 'Dataset fulldive-bg' });
    const versions = await within(details).findByLabelText('Versions');
    const keys = within(versions).getAllByRole('button');
    expect(keys.map((key) => key.textContent)).toEqual(['v1.0.0', 'v0.9.0']);
    expect(keys[0]).toHaveAttribute('aria-pressed', 'true');
    expect(within(versions).getByText('No snapshot')).toBeInTheDocument();
    expect(within(versions).getByText('bld')).toBeInTheDocument();

    expect(within(details).getByRole('heading', { name: 'fulldive-bg v1.0.0' })).toBeInTheDocument();
    expect(within(details).getByTitle(COMMIT)).toBeInTheDocument();
    expect(within(details).getByText('fulldive-bg-v1.0.0')).toBeInTheDocument();
    const hashes = within(details).getByLabelText('Dataset hashes');
    expect(within(hashes).getByText('a'.repeat(32))).toBeInTheDocument();
    expect(within(hashes).getByText('null')).toBeInTheDocument();
    // The release form stays closed until Release is pressed.
    expect(within(details).queryByRole('region', { name: 'Release form' })).not.toBeInTheDocument();
  });

  test('a version known only from the changelog shows its change and no snapshot', async () => {
    renderPage();
    const details = await screen.findByRole('region', { name: 'Dataset fulldive-bg' });
    await userEvent.click(await within(details).findByRole('button', { name: 'v0.9.0' }));
    expect(await within(details).findByRole('heading', { name: 'fulldive-bg v0.9.0' })).toBeInTheDocument();
    expect(
      within(details).getByText('Released before MLflow recorded releases; only its changelog is kept.'),
    ).toBeInTheDocument();
    expect(within(details).queryByLabelText('Dataset hashes')).not.toBeInTheDocument();
  });

  test('Release opens the release form in place of the versions, and Cancel closes it', async () => {
    renderPage();
    const details = await screen.findByRole('region', { name: 'Dataset fulldive-bg' });
    const open = within(details).getByRole('button', { name: 'Release' });
    await userEvent.click(open);
    const form = within(details).getByRole('region', { name: 'Release form' });
    expect(within(form).getByRole('heading', { name: 'Release a new version of fulldive-bg' })).toBeInTheDocument();
    expect(within(form).getByText('v1.0.1 (patch)')).toBeInTheDocument();
    expect(within(form).getByText('Describe the change to enable checks and releasing.')).toBeInTheDocument();
    expect(within(form).getByRole('button', { name: 'Release' })).toBeDisabled();
    expect(within(details).queryByLabelText('Versions')).not.toBeInTheDocument();
    expect(open).toBeDisabled();

    await userEvent.click(within(form).getByRole('button', { name: 'Cancel' }));
    expect(within(details).queryByRole('region', { name: 'Release form' })).not.toBeInTheDocument();
    expect(await within(details).findByLabelText('Versions')).toBeInTheDocument();
  });

  test('a failed archive is reported below the dataset title, not beside its button', async () => {
    jest.mocked(archiveDataset).mockRejectedValue(new Error('job 1 (fulldive-bg v1.0.0) is still running'));
    renderPage();
    const details = await screen.findByRole('region', { name: 'Dataset fulldive-bg' });
    await userEvent.click(within(details).getByRole('button', { name: 'Archive' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Archive' }));
    expect(await within(details).findByText('Archive failed')).toBeInTheDocument();
    expect(within(details).getByText('job 1 (fulldive-bg v1.0.0) is still running')).toBeInTheDocument();
    // The header row is the closest element holding both the title and its action.
    const heading = within(details).getByRole('heading', { name: 'fulldive-bg' });
    let headerRow = within(details).getByRole('button', { name: 'Archive' }).parentElement as HTMLElement;
    while (!headerRow.contains(heading)) {
      headerRow = headerRow.parentElement as HTMLElement;
    }
    expect(headerRow).not.toContainElement(within(details).getByText('Archive failed'));
  });
});
