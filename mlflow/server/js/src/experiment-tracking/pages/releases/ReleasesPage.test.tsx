import userEvent from '@testing-library/user-event';
import { renderWithIntl, screen, waitFor, within } from '../../../common/utils/TestUtils.react18';
import { QueryClient, QueryClientProvider } from '../../../common/utils/reactQueryHooks';
import { TestRouter, testRoute } from '../../../common/utils/RoutingTestUtils';
import { getArtifactLocationUrl, getReleaseArtifactRunUuid } from '../../../common/utils/ArtifactUtils';
import { DesignSystemProvider } from '@databricks/design-system';
import ReleasesPage from './ReleasesPage';
import {
  archiveRelease,
  fetchReleaseVersion,
  fetchReleaseVersions,
  fetchReleases,
  publishReleaseVersion,
  type ReleaseVersion,
} from './releasesApi';

jest.mock('./releasesApi', () => ({
  ...jest.requireActual('./releasesApi'),
  fetchReleases: jest.fn(),
  fetchReleaseVersions: jest.fn(),
  fetchReleaseVersion: jest.fn(),
  publishReleaseVersion: jest.fn(),
  archiveRelease: jest.fn(),
}));

// The artifact viewers fetch real files; the page only has to hand them the release file.
jest.mock('../../components/artifact-view-components/ShowArtifactPage', () => ({
  __esModule: true,
  default: ({ runUuid, path }: { runUuid: string; path: string }) => {
    const { getArtifactLocationUrl: mockGetUrl } = jest.requireActual('../../../common/utils/ArtifactUtils');
    return <div data-testid="artifact-preview">{mockGetUrl(path, runUuid)}</div>;
  },
}));

// The picker has its own tests; here it adds one file and one directory at once.
jest.mock('./ReleaseSourcePicker', () => ({
  ReleaseSourcePicker: ({ onAdd }: { onAdd: (entries: unknown[]) => void }) => (
    <button
      onClick={() =>
        onAdd([
          {
            name: 'flexibin0.bin',
            path: 'deployment/flexibin0.bin',
            isDir: false,
            source: 'http://a/r59/flexibin0.bin',
          },
          { name: 'group_hud', path: 'data/images/group_hud', isDir: true, source: 'https://g/-/tree/c/group_hud' },
        ])
      }
    >
      Pick sources
    </button>
  ),
}));

const ARTIFACTS = 'http://artifacts:5050/api/2.0/mlflow-artifacts/artifacts/releases';

const buildVersion = (version: string, changelog: string): ReleaseVersion => ({
  name: 'deepdet',
  version,
  changelog,
  release_time: Date.UTC(2026, 10, 4, 8, 0, 0),
  download_url: `${ARTIFACTS}/deepdet/deepdet-${version}.zip`,
});

const v11 = {
  ...buildVersion('v1.1', 'Retrained weights'),
  manifest: {
    path: 'manifest.json',
    md5: '0ae18ccd7bb4ce45bde55e567b3d623c',
    size: 653,
    url: `${ARTIFACTS}/deepdet/v1.1/manifest.json`,
  },
  files: [
    {
      path: 'flexibin0.bin',
      md5: '1253629e9b6e62fe6b3c0646002b6042',
      size: 12879808,
      source: 'http://artifacts:5050/api/2.0/mlflow-artifacts/artifacts/14/run/artifacts/flexibin0.bin',
      url: `${ARTIFACTS}/deepdet/v1.1/flexibin0.bin`,
    },
    {
      path: 'metadata_info.json',
      md5: 'e2dab41a98e91d521cdfb01dd07487cf',
      size: 20,
      source: 'http://artifacts:5050/api/2.0/mlflow-artifacts/artifacts/14/run/artifacts/metadata_info.json',
      url: `${ARTIFACTS}/deepdet/v1.1/metadata_info.json`,
    },
  ],
};

const renderPage = (entry = '/releases') =>
  renderWithIntl(
    <DesignSystemProvider>
      <QueryClientProvider client={new QueryClient()}>
        <TestRouter initialEntries={[entry]} routes={[testRoute(<ReleasesPage />)]} />
      </QueryClientProvider>
    </DesignSystemProvider>,
  );

beforeEach(() => {
  jest.mocked(fetchReleases).mockResolvedValue([
    {
      name: 'deepdet',
      status: 'released',
      storage_url: `${ARTIFACTS}/deepdet`,
      latest: buildVersion('v1.1', 'Retrained weights'),
      version_count: 2,
    },
    {
      name: 'old-model',
      status: 'archived',
      storage_url: `${ARTIFACTS}/old-model`,
      latest: { ...buildVersion('v3.0', 'Last weights'), name: 'old-model' },
      version_count: 4,
    },
  ]);
  jest.mocked(fetchReleaseVersions).mockImplementation(async (name: string) =>
    name === 'deepdet'
      ? {
          name,
          archived: false,
          versions: [buildVersion('v1.1', 'Retrained weights'), buildVersion('v1.0', 'First release')],
          next_versions: ['v1.2', 'v2.0'],
        }
      : { name, archived: name === 'old-model', versions: [], next_versions: ['v1.0'] },
  );
  jest.mocked(fetchReleaseVersion).mockResolvedValue(v11);
});

describe('ReleasesPage', () => {
  test('splits the page into the release list, the versions and the selected version', async () => {
    renderPage();
    const list = await screen.findByRole('region', { name: 'All releases' });
    const releases = within(list).getByLabelText('Releases');
    expect(within(releases).getByText('released')).toBeInTheDocument();
    expect(within(releases).getByText(`${ARTIFACTS}/deepdet`)).toBeInTheDocument();
    // An archived release stays hidden until asked for.
    expect(within(releases).queryByText('old-model')).not.toBeInTheDocument();
    expect(await screen.findByRole('region', { name: 'Versions of deepdet' })).toBeInTheDocument();
    const version = await screen.findByRole('region', { name: 'deepdet v1.1' });
    expect(await within(version).findByLabelText('Files')).toBeInTheDocument();
    // Section 2 already shows the changelog and release time; section 3 is only the files.
    expect(within(version).queryByText('Changelog')).not.toBeInTheDocument();
    expect(within(version).queryByText(/The zip holds/)).not.toBeInTheDocument();
  });

  test('lists releases, versions with their archive and files with their sources', async () => {
    renderPage();
    // The design-system table carries its label on the wrapper around role=table.
    const versions = await screen.findByLabelText('Versions');
    expect(within(versions).getByText('Retrained weights')).toBeInTheDocument();
    expect(within(versions).getByText('First release')).toBeInTheDocument();
    expect(within(versions).getByRole('link', { name: 'Download deepdet-v1.1.zip' })).toHaveAttribute(
      'href',
      `${ARTIFACTS}/deepdet/deepdet-v1.1.zip`,
    );

    const files = await screen.findByLabelText('Files');
    expect(within(files).getByText('1253629e9b6e62fe6b3c0646002b6042')).toBeInTheDocument();
    expect(within(files).getByText('12.3 MiB')).toBeInTheDocument();
    expect(within(files).getByText(v11.files[0].source)).toBeInTheDocument();
    expect(within(files).getByRole('link', { name: 'Download flexibin0.bin' })).toHaveAttribute(
      'href',
      `${ARTIFACTS}/deepdet/v1.1/flexibin0.bin`,
    );
    expect(fetchReleaseVersion).toHaveBeenCalledWith('deepdet', 'v1.1');

    // The generated manifest is listed first, with its own digest and download but no source.
    const keys = within(files).getAllByRole('button', { pressed: false });
    expect(keys.map((key) => key.textContent)).toEqual(['manifest.json', 'flexibin0.bin', 'metadata_info.json']);
    expect(within(files).getByText('0ae18ccd7bb4ce45bde55e567b3d623c')).toBeInTheDocument();
    expect(within(files).getByText('653 B')).toBeInTheDocument();
    expect(within(files).getByText('Generated by MLflow; lists every file of the version')).toBeInTheDocument();
    expect(within(files).getByRole('link', { name: 'Download manifest.json' })).toHaveAttribute(
      'href',
      `${ARTIFACTS}/deepdet/v1.1/manifest.json`,
    );
  });

  test('previews a selected file through the release file endpoint', async () => {
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'metadata_info.json' }));
    expect(await screen.findByTestId('artifact-preview')).toHaveTextContent(
      'ajax-api/2.0/deeplore/releases/deepdet/versions/v1.1/file?path=metadata_info.json',
    );
    await userEvent.click(screen.getByRole('button', { name: 'manifest.json' }));
    expect(await screen.findByTestId('artifact-preview')).toHaveTextContent(
      'ajax-api/2.0/deeplore/releases/deepdet/versions/v1.1/file?path=manifest.json',
    );
    expect(getArtifactLocationUrl('group hud/a.png', getReleaseArtifactRunUuid('taxon', 'v2.0'))).toBe(
      'ajax-api/2.0/deeplore/releases/taxon/versions/v2.0/file?path=group%20hud%2Fa.png',
    );
    expect(getArtifactLocationUrl('a.png', 'run1')).toBe('get-artifact?path=a.png&run_uuid=run1');
  });

  test('publishes the next version from kept, deleted and added files', async () => {
    jest.mocked(publishReleaseVersion).mockResolvedValue({ ...buildVersion('v1.2', 'New weights'), files: [] });
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Release' }));
    const form = await screen.findByRole('region', { name: 'Release form' });
    expect(within(form).getByRole('heading', { name: 'Release a new version of deepdet' })).toBeInTheDocument();
    expect(await within(form).findByText('metadata_info.json')).toBeInTheDocument();
    expect(within(form).getByText('v1.2 (minor)')).toBeInTheDocument();

    await userEvent.click(within(form).getByRole('checkbox', { name: 'Delete metadata_info.json' }));
    await userEvent.click(within(form).getByRole('button', { name: 'Add files' }));
    await userEvent.click(screen.getByRole('button', { name: 'Pick sources' }));
    // The added file replaces the kept one at the same path; the directory keeps its trailing slash.
    expect(within(form).getByText('Replaced')).toBeInTheDocument();
    expect(within(form).getByRole('textbox', { name: 'Path of https://g/-/tree/c/group_hud' })).toHaveValue(
      'group_hud/',
    );
    expect(within(form).getByRole('button', { name: 'Release' })).toBeDisabled();

    await userEvent.type(within(form).getByRole('textbox', { name: 'Changelog' }), 'New weights');
    await userEvent.click(within(form).getByRole('button', { name: 'Release' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Release' }));

    await waitFor(() =>
      expect(publishReleaseVersion).toHaveBeenCalledWith(
        'deepdet',
        'v1.2',
        'New weights',
        [
          { path: 'flexibin0.bin', source: 'http://a/r59/flexibin0.bin' },
          { path: 'group_hud', source: 'https://g/-/tree/c/group_hud' },
        ],
        ['metadata_info.json'],
      ),
    );
    expect(await screen.findByText('Released deepdet v1.2.')).toBeInTheDocument();
  });

  test('shows why the server refused a version', async () => {
    jest.mocked(publishReleaseVersion).mockRejectedValue(new Error('path(s) name both a file and a directory: a'));
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Release' }));
    const form = await screen.findByRole('region', { name: 'Release form' });
    await within(form).findByText('metadata_info.json');
    await userEvent.type(within(form).getByRole('textbox', { name: 'Changelog' }), 'Broken');
    await userEvent.click(within(form).getByRole('button', { name: 'Release' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Release' }));
    expect(await within(form).findByText('Releasing deepdet v1.2 failed')).toBeInTheDocument();
    expect(within(form).getByText('path(s) name both a file and a directory: a')).toBeInTheDocument();
  });

  test('a new release starts at v1.0 under a valid, unused name', async () => {
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Create' }));
    const dialog = await screen.findByRole('dialog');
    const name = within(dialog).getByRole('textbox', { name: 'Name' });
    await userEvent.type(name, 'Deep_Det');
    expect(within(dialog).getByText('Use lowercase letters and digits, joined by single hyphens.')).toBeInTheDocument();
    await userEvent.clear(name);
    await userEvent.type(name, 'deepdet');
    expect(within(dialog).getByText(/already exists/)).toBeInTheDocument();
    await userEvent.clear(name);
    await userEvent.type(name, 'taxon');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create' }));

    const form = await screen.findByRole('region', { name: 'Release form' });
    expect(within(form).getByRole('heading', { name: 'Release the first version of taxon' })).toBeInTheDocument();
    expect(await within(form).findByText('v1.0 (first release)')).toBeInTheDocument();
    expect(
      within(form).getByText('No files yet. Add files from an MLflow run or a GitLab commit.'),
    ).toBeInTheDocument();
    expect(fetchReleaseVersions).toHaveBeenCalledWith('taxon');
  });

  test('archived releases show on request, and Archive asks before archiving', async () => {
    jest.mocked(archiveRelease).mockResolvedValue({});
    renderPage();
    const versions = await screen.findByRole('region', { name: 'Versions of deepdet' });
    await userEvent.click(within(versions).getByRole('button', { name: 'Archive' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Archive hides deepdet from the list and stops new versions.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Archive' }));
    await waitFor(() => expect(archiveRelease).toHaveBeenCalledWith('deepdet'));

    await userEvent.click(screen.getByRole('checkbox', { name: 'Show archived' }));
    const releases = within(screen.getByRole('region', { name: 'All releases' })).getByLabelText('Releases');
    await userEvent.click(within(releases).getByRole('button', { name: 'old-model' }));
    const archived = await screen.findByRole('region', { name: 'Versions of old-model' });
    expect(within(archived).getByRole('button', { name: 'Release' })).toBeDisabled();
    expect(within(archived).getByRole('button', { name: 'Unarchive' })).toBeEnabled();
  });

  test('explains an empty listing and a failed one', async () => {
    jest.mocked(fetchReleases).mockResolvedValueOnce([]);
    const { unmount } = renderPage();
    expect(await screen.findByText('No releases yet. Create one with Create.')).toBeInTheDocument();
    unmount();

    jest.mocked(fetchReleases).mockRejectedValueOnce(new Error('releases need a SQL backend store'));
    renderPage();
    expect(await screen.findByText('Unable to load releases')).toBeInTheDocument();
    expect(screen.getByText('releases need a SQL backend store')).toBeInTheDocument();
  });
});
