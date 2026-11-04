import { renderWithIntl, screen } from '../../../common/utils/TestUtils.react18';
import { DesignSystemProvider } from '@databricks/design-system';
import {
  COLUMN_WIDTHS,
  CopyIconButton,
  DownloadIconButton,
  EntityHeader,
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

  test('columns take fixed widths or a zero basis, so content never resizes them', () => {
    expect(getFixedColumn(COLUMN_WIDTHS.time)).toEqual({
      css: { flex: '0 0 168px', alignContent: 'center' },
      align: 'left',
    });
    expect(getFixedColumn(COLUMN_WIDTHS.size, 'right')).toMatchObject({ css: { flex: '0 0 96px' }, align: 'right' });
    expect(getFlexColumn(2)).toMatchObject({ css: { flex: '2 1 0', minWidth: 0 }, align: 'left' });
  });

  test('an entity title keeps its actions at the end of the row and shows the full title on hover', () => {
    renderUi(<EntityHeader title="a-very-long-release-name" actions={<button>Publish new version</button>} />);
    expect(screen.getByRole('heading', { name: 'a-very-long-release-name' })).toHaveAttribute(
      'title',
      'a-very-long-release-name',
    );
    expect(screen.getByRole('button', { name: 'Publish new version' })).toBeInTheDocument();
  });
});
