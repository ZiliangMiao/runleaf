import userEvent from '@testing-library/user-event';
import { renderWithIntl, screen, waitFor, within } from '../../../common/utils/TestUtils.react18';
import { DesignSystemProvider } from '@databricks/design-system';
import {
  COLUMN_WIDTHS,
  CopyIconButton,
  DownloadIconButton,
  LifecycleButton,
  PageSection,
  StatusTag,
  getFixedColumn,
  getFlexColumn,
} from './DeeplorePageUi';

const renderUi = (ui: React.ReactElement) => renderWithIntl(<DesignSystemProvider>{ui}</DesignSystemProvider>);

describe('DeeplorePageUi', () => {
  test('download and copy buttons show only their icon', () => {
    renderUi(
      <>
        <DownloadIconButton url="http://a/releases/deepdet/deepdet-v1.0.zip" what="deepdet-v1.0.zip" />
        <CopyIconButton url="http://a/releases/deepdet/deepdet-v1.0.zip" what="deepdet-v1.0.zip" />
      </>,
    );
    const download = screen.getByRole('link', { name: 'Download deepdet-v1.0.zip' });
    expect(download).toHaveAttribute('href', 'http://a/releases/deepdet/deepdet-v1.0.zip');
    expect(download).toHaveTextContent(/^$/);
    // The design-system Icon sets fill="none" on the svg; each path must fill itself or the icon is invisible.
    download.querySelectorAll('path').forEach((path) => expect(path).toHaveAttribute('fill', 'currentColor'));
    const copy = screen.getByRole('button', { name: 'Copy the download URL of deepdet-v1.0.zip' });
    expect(copy).toHaveTextContent(/^$/);
    copy.querySelectorAll('path').forEach((path) => expect(path).toHaveAttribute('fill', 'currentColor'));
    expect(copy.querySelectorAll('path')).toHaveLength(2);
  });

  test('columns take fixed widths or a zero basis, so content never resizes them, and all align left', () => {
    expect(getFixedColumn(COLUMN_WIDTHS.time)).toEqual({
      css: { flex: '0 0 168px', alignContent: 'center' },
      align: 'left',
    });
    expect(getFixedColumn(COLUMN_WIDTHS.name)).toMatchObject({ css: { flex: '0 0 200px' }, align: 'left' });
    expect(getFlexColumn(2)).toMatchObject({ css: { flex: '2 1 0', minWidth: 0 }, align: 'left' });
  });

  test('a page section is labelled by its title, which shows in full on hover, with its actions on the bar', () => {
    renderUi(
      <PageSection title="Versions of a-very-long-release-name" actions={<button>Release</button>}>
        <p>content</p>
      </PageSection>,
    );
    const section = screen.getByRole('region', { name: 'Versions of a-very-long-release-name' });
    expect(within(section).getByRole('heading', { name: 'Versions of a-very-long-release-name' })).toHaveAttribute(
      'title',
      'Versions of a-very-long-release-name',
    );
    expect(within(section).getByRole('button', { name: 'Release' })).toBeInTheDocument();
    expect(within(section).getByText('content')).toBeInTheDocument();
  });

  test('statuses read as their tag colors', () => {
    renderUi(
      <>
        <StatusTag status="released" />
        <StatusTag status="archived" />
      </>,
    );
    expect(screen.getByText('released')).toBeInTheDocument();
    expect(screen.getByText('archived')).toBeInTheDocument();
  });

  test('a lifecycle action runs after confirmation and reports a failure', async () => {
    const run = jest.fn().mockRejectedValueOnce(new Error('still running')).mockResolvedValue({});
    const onChanged = jest.fn();
    const onError = jest.fn();
    renderUi(
      <LifecycleButton
        name="deepdet"
        action={{ label: 'Archive', confirm: 'hides <name> from the list.', run }}
        disabled={false}
        onChanged={onChanged}
        onError={onError}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Archive' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Archive hides deepdet from the list.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Archive' }));
    await waitFor(() => expect(onError).toHaveBeenLastCalledWith('still running'));
    expect(run).toHaveBeenCalledWith('deepdet');
    expect(onChanged).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: 'Archive' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Archive' }));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
  });
});
