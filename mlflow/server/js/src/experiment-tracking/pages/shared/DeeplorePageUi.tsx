/**
 * Deeplore page UI shared by the Datasets and Releases pages, so that both read alike and keep their layout
 * whatever strings they show.
 *
 * Text roles: every text takes exactly one role, and size, weight and color carry only these meanings.
 *
 * | Role         | Size      | Weight  | Color     | Meaning                                                     |
 * | ------------ | --------- | ------- | --------- | ----------------------------------------------------------- |
 * | page title   | Header    | bold    | primary   | the page                                                    |
 * | entity title | lg (18)   | bold    | primary   | the selected dataset or release                             |
 * | block title  | md (13)   | bold    | primary   | one panel, table or form                                    |
 * | column title | md        | bold    | primary   | a table column                                              |
 * | body         | md        | regular | primary   | a value                                                     |
 * | key          | md        | regular | link      | clickable: selects a row, or opens a URL in a new tab       |
 * | selected key | md        | bold    | link      | the selected row; the only bold text outside titles         |
 * | label        | md        | regular | secondary | the name of a field                                         |
 * | hint         | sm (12)   | regular | secondary | an explanation, empty state or count                        |
 * | identifier   | md, mono  | regular | primary   | a string compared character by character: md5, hash, commit |
 * | error        | md        | regular | danger    | why an input or an action fails                             |
 *
 * Tags: lime = present, released or added; default = absent, unreleased or kept; coral = removed by the new
 * version, whose path is also struck through; charcoal = archived.
 *
 * Fixed layout: a table has fixed-width columns (one width per kind of column, shared across tables) and
 * flexible ones with a zero basis, so no string moves a column. A cell holds one line, centred vertically,
 * and shows its full text on hover (only a changelog table, where changes are read in full, wraps); times, sizes, counts and versions use tabular digits, sizes and counts
 * align right. Actions sit at the right end of their header or row, as icon buttons in tables.
 *
 * Sections: errors, text roles, headers, tables, icons, icon buttons.
 * Naming: get* derives a value; components are named after their role.
 */
import {
  Button,
  Icon,
  Typography,
  useDesignSystemTheme,
  type ButtonProps,
  type TagProps,
} from '@databricks/design-system';
import { ErrorWrapper } from '../../../common/utils/ErrorWrapper';
import Utils from '../../../common/utils/Utils';
import { CopyButton } from '../../../shared/building_blocks/CopyButton';

// ===== Errors =====

export const getErrorMessage = (error: unknown) =>
  error instanceof ErrorWrapper ? error.getMessageField() : error instanceof Error ? error.message : String(error);

// ===== Text roles =====

const MONOSPACE = 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace';
const ONE_LINE = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as const;
const TABULAR = { fontVariantNumeric: 'tabular-nums' } as const;

export const TAG_COLORS: Record<'present' | 'absent' | 'removed' | 'archived', TagProps['color']> = {
  present: 'lime',
  absent: 'default',
  removed: 'coral',
  archived: 'charcoal',
};

/** Label role: the name of a field, above an input or left of a value. */
export const FieldLabel = ({ children, htmlFor }: { children: React.ReactNode; htmlFor?: string }) => {
  const { theme } = useDesignSystemTheme();
  return (
    <label
      htmlFor={htmlFor}
      css={{ display: 'block', color: theme.colors.textSecondary, fontSize: theme.typography.fontSizeMd }}
    >
      {children}
    </label>
  );
};

/** Identifier role: one line of monospace text at the body size, full on hover. */
export const Identifier = ({ children }: { children: string }) => {
  const { theme } = useDesignSystemTheme();
  return (
    <span
      title={children}
      css={{ ...ONE_LINE, display: 'block', fontFamily: MONOSPACE, fontSize: theme.typography.fontSizeMd }}
    >
      {children}
    </span>
  );
};

/** Body role for a time: always 19 characters with tabular digits, so times align in a column. */
export const Timestamp = ({ ms }: { ms: number }) => <span css={TABULAR}>{Utils.formatTimestamp(ms)}</span>;

/** Body role for a number: tabular digits, so a column of them aligns. */
export const Numeric = ({ children }: { children: React.ReactNode }) => <span css={TABULAR}>{children}</span>;

/** Error role: why an input or an action fails. */
export const ErrorText = ({ children }: { children: React.ReactNode }) => {
  const { theme } = useDesignSystemTheme();
  return (
    <span css={{ display: 'block', color: theme.colors.textValidationDanger, fontSize: theme.typography.fontSizeMd }}>
      {children}
    </span>
  );
};

/** Key role: one line of link text that selects a row; bold while its row is selected. */
export const KeyButton = ({
  label,
  selected,
  onSelect,
  componentId,
}: {
  label: string;
  selected: boolean;
  onSelect: () => void;
  componentId: string;
}) => (
  <Button
    componentId={componentId}
    type="link"
    aria-pressed={selected}
    title={label}
    onClick={(event) => {
      event.stopPropagation();
      onSelect();
    }}
    css={{
      ...TABULAR,
      padding: 0,
      height: 'auto',
      maxWidth: '100%',
      justifyContent: 'flex-start',
      fontWeight: selected ? 600 : 400,
      '& > span': ONE_LINE,
    }}
  >
    {label}
  </Button>
);

/** Key role: one line of a URL that opens in a new tab, full on hover. */
export const ExternalLink = ({ href }: { href: string }) => (
  <a
    href={href}
    target="_blank"
    rel="noopener noreferrer"
    title={href}
    onClick={(event) => event.stopPropagation()}
    css={{ ...ONE_LINE, display: 'block' }}
  >
    {href}
  </a>
);

// ===== Headers =====

const HeaderRow = ({ title, actions }: { title: React.ReactNode; actions?: React.ReactNode }) => {
  const { theme } = useDesignSystemTheme();
  return (
    <div css={{ display: 'flex', alignItems: 'center', gap: theme.spacing.md, minHeight: 32, minWidth: 0 }}>
      <div css={{ flex: '1 1 0', minWidth: 0 }}>{title}</div>
      {actions && (
        <div css={{ display: 'flex', alignItems: 'center', gap: theme.spacing.sm, flexShrink: 0 }}>{actions}</div>
      )}
    </div>
  );
};

/** Entity title on the left, the entity's actions fixed at the right. */
export const EntityHeader = ({ title, actions }: { title: string; actions?: React.ReactNode }) => (
  <HeaderRow
    title={
      <Typography.Title level={3} withoutMargins title={title} css={ONE_LINE}>
        {title}
      </Typography.Title>
    }
    actions={actions}
  />
);

/** Block title on the left, the block's controls fixed at the right. */
export const BlockHeader = ({ title, actions }: { title: string; actions?: React.ReactNode }) => (
  <HeaderRow
    title={
      <Typography.Title level={4} withoutMargins title={title} css={ONE_LINE}>
        {title}
      </Typography.Title>
    }
    actions={actions}
  />
);

const FIELD_LABEL_WIDTH = 120;

/** A field: its label at a fixed width on the left, so that the values of a list of fields line up. */
export const Field = ({ label, children }: { label: string; children: React.ReactNode }) => {
  const { theme } = useDesignSystemTheme();
  return (
    <div css={{ display: 'flex', gap: theme.spacing.sm, minWidth: 0 }}>
      <div css={{ flex: `0 0 ${FIELD_LABEL_WIDTH}px` }}>
        <FieldLabel>{label}</FieldLabel>
      </div>
      {/* The value is body text; without a size it would inherit the larger page default. */}
      <div css={{ flex: '1 1 0', minWidth: 0, overflowWrap: 'anywhere', fontSize: theme.typography.fontSizeMd }}>
        {children}
      </div>
    </div>
  );
};

/** A bordered panel holding one block: its header, then its content. */
export const Panel = ({ label, children }: { label: string; children: React.ReactNode }) => {
  const { theme } = useDesignSystemTheme();
  return (
    <section
      aria-label={label}
      css={{
        display: 'flex',
        flexDirection: 'column',
        gap: theme.spacing.md,
        minWidth: 0,
        border: `1px solid ${theme.colors.border}`,
        borderRadius: theme.borders.borderRadiusMd,
        padding: theme.spacing.md,
      }}
    >
      {children}
    </section>
  );
};

// ===== Tables =====

/** Fixed column widths in px, one per kind of column, so the same kind lines up across tables and pages. */
export const COLUMN_WIDTHS = {
  version: 120,
  status: 112,
  time: 168,
  size: 96,
  md5: 288,
  units: 400,
  // The last column of a table: its actions or a count, so the columns before it line up.
  end: 96,
} as const;

/**
 * Props of a fixed-width column; spread them on the header and on every cell of the column. The alignment
 * goes through the design-system align prop, which the table writes as an inline style.
 */
export const getFixedColumn = (width: number, align: 'left' | 'right' = 'left') => ({
  css: { flex: `0 0 ${width}px`, alignContent: 'center' },
  align,
});

/** Props of a flexible column; a zero basis keeps its width independent of its content. */
export const getFlexColumn = (grow = 1) => ({
  css: { flex: `${grow} 1 0`, minWidth: 0, alignContent: 'center' },
  align: 'left' as const,
});

/** Style of a clickable row, highlighted while selected. */
export const getRowStyle = (selected: boolean, highlight: string) => ({
  cursor: 'pointer',
  background: selected ? highlight : undefined,
});

/** The design-system table fills its parent's height; a block parent lets it size to its rows. */
export const TableBlock = ({ children }: { children: React.ReactNode }) => (
  <div css={{ minWidth: 0, overflowX: 'auto' }}>{children}</div>
);

// ===== Icons =====
// Paths of GitHub's Octicons (MIT license): download-16 and copy-16. The design-system Icon
// passes fill="none" to the svg, so each path carries its own fill, as in the design-system icons.

const DownloadSvg = (props: React.SVGProps<SVGSVGElement>) => (
  <svg viewBox="0 0 16 16" width="1em" height="1em" {...props}>
    <path
      fill="currentColor"
      d="M2.75 14A1.75 1.75 0 0 1 1 12.25v-2.5a.75.75 0 0 1 1.5 0v2.5c0 .138.112.25.25.25h10.5a.25.25 0 0 0 .25-.25v-2.5a.75.75 0 0 1 1.5 0v2.5A1.75 1.75 0 0 1 13.25 14Z"
    />
    <path
      fill="currentColor"
      d="M7.25 7.689V2a.75.75 0 0 1 1.5 0v5.689l1.97-1.969a.749.749 0 1 1 1.06 1.06l-3.25 3.25a.749.749 0 0 1-1.06 0L4.22 6.78a.749.749 0 1 1 1.06-1.06l1.97 1.969Z"
    />
  </svg>
);

const CopySvg = (props: React.SVGProps<SVGSVGElement>) => (
  <svg viewBox="0 0 16 16" width="1em" height="1em" {...props}>
    <path
      fill="currentColor"
      d="M0 6.75C0 5.784.784 5 1.75 5h1.5a.75.75 0 0 1 0 1.5h-1.5a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-1.5a.75.75 0 0 1 1.5 0v1.5A1.75 1.75 0 0 1 9.25 16h-7.5A1.75 1.75 0 0 1 0 14.25Z"
    />
    <path
      fill="currentColor"
      d="M5 1.75C5 .784 5.784 0 6.75 0h7.5C15.216 0 16 .784 16 1.75v7.5A1.75 1.75 0 0 1 14.25 11h-7.5A1.75 1.75 0 0 1 5 9.25Zm1.75-.25a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-7.5a.25.25 0 0 0-.25-.25Z"
    />
  </svg>
);

export const GithubDownloadIcon = () => <Icon component={DownloadSvg} />;
export const GithubCopyIcon = () => <Icon component={CopySvg} />;

// ===== Icon buttons =====

const ICON_BUTTON_PROPS: Partial<ButtonProps> = { size: 'small' };

/** Download one URL; the tooltip and accessible name say what. */
export const DownloadIconButton = ({ url, what }: { url: string; what: string }) => (
  <Button
    componentId="mlflow.deeplore.download"
    {...ICON_BUTTON_PROPS}
    icon={<GithubDownloadIcon />}
    href={url}
    aria-label={`Download ${what}`}
    title={`Download ${what}`}
    onClick={(event) => event.stopPropagation()}
  />
);

/** Copy one URL, e.g. for wget; the button confirms the copy. */
export const CopyIconButton = ({ url, what }: { url: string; what: string }) => (
  <span onClick={(event) => event.stopPropagation()} role="presentation">
    <CopyButton
      componentId="mlflow.deeplore.copy_url"
      {...ICON_BUTTON_PROPS}
      type={undefined}
      showLabel={false}
      icon={<GithubCopyIcon />}
      copyText={url}
      aria-label={`Copy the download URL of ${what}`}
      title={`Copy the download URL of ${what}`}
    />
  </span>
);
