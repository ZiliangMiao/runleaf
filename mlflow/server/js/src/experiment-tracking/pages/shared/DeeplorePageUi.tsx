/**
 * Deeplore page UI shared by the Datasets and Releases pages, so that both read alike, work alike and keep
 * their layout whatever strings they show.
 *
 * Page layout: below the page header, three sections, each a bordered box opened by a tinted bar that holds
 * its section title and actions:
 *
 * 1. the list of every dataset or release (Show archived, Create and Refresh sit in the page header);
 * 2. the versions of the selected one, newest first, with Release and its lifecycle action on the bar;
 *    Release swaps the versions table for the release form until it releases or is cancelled;
 * 3. the selected version, titled "<name> <version>", as one table that repeats nothing from section 2:
 *    the files of a release, or the fields of a dataset version in a field table, whose titles form its
 *    first column instead of its first row.
 *
 * Text roles: every text takes exactly one role, and size, weight and color carry only these meanings.
 *
 * | Role          | Size      | Weight  | Color     | Meaning                                                     |
 * | ------------- | --------- | ------- | --------- | ----------------------------------------------------------- |
 * | page title    | Header    | bold    | primary   | the page                                                    |
 * | section title | lg (18)   | bold    | primary   | one of the three sections, on its tinted bar                |
 * | block title   | md (13)   | bold    | primary   | a part of a section: a form, its files, a preview           |
 * | column title  | md        | bold    | primary   | a table column, or a row of a field table                   |
 * | body          | md        | regular | primary   | a value                                                     |
 * | key           | md        | regular | link      | clickable: selects a row, or opens a URL in a new tab       |
 * | selected key  | md        | bold    | link      | the selected row; the only bold text outside titles         |
 * | label         | md        | regular | secondary | the name of a field                                         |
 * | hint          | sm (12)   | regular | secondary | an explanation, empty state or count                        |
 * | identifier    | md, mono  | regular | primary   | a string compared character by character: md5, hash, commit |
 * | error         | md        | regular | danger    | why an input or an action fails                             |
 *
 * Tags: lime = present, released or added; default = absent, unreleased or kept; coral = removed by the new
 * version, whose path is also struck through; charcoal = archived.
 *
 * Actions: one label per kind of action, in the same place on both pages.
 *
 * | Label                       | Where                                     | Does                                    |
 * | --------------------------- | ----------------------------------------- | --------------------------------------- |
 * | Create                      | page header, primary; its dialog          | starts a new dataset or release         |
 * | Refresh                     | page header                               | reloads the page                        |
 * | Release                     | versions bar, primary; form; confirmation | opens the release form, then releases   |
 * | Archive, Unarchive, Delete  | versions bar, after Release; confirmation | hides, restores or removes the entity   |
 * | Check                       | dataset release form                      | validates a dataset without releasing   |
 * | Cancel                      | form footer and dialogs                   | leaves without changing anything        |
 *
 * Buttons outside tables take the default size; inside a table row they are small icon buttons.
 *
 * Fixed layout: a table has fixed-width columns (one width per kind of column, shared across tables) and
 * flexible ones with a zero basis, so no string moves a column. Every cell and column title is aligned
 * left; a cell holds one line, centred vertically, and shows its full text on hover, while the selected
 * version's fields show it in full. Times, sizes, counts and versions use tabular digits, and the columns
 * shared by the lists and the versions tables (name, status, version, release time, last column) line up.
 *
 * Sections: errors, text roles, headers, tables, icons, icon buttons, lifecycle, versions, release forms.
 * Naming: get* derives a value; components are named after their role.
 */
import { useState } from 'react';
import {
  Button,
  Icon,
  Input,
  LegacySelect,
  Modal,
  Table,
  TableCell,
  TableHeader,
  TableRow,
  Tag,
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

export type EntityStatus = 'released' | 'unreleased' | 'archived';

const STATUS_COLORS: Record<EntityStatus, keyof typeof TAG_COLORS> = {
  released: 'present',
  unreleased: 'absent',
  archived: 'archived',
};

/** The status of a dataset or release, colored by the tag meanings. */
export const StatusTag = ({ status }: { status: EntityStatus }) => (
  <Tag componentId="mlflow.deeplore.status" color={TAG_COLORS[STATUS_COLORS[status]]} css={{ margin: 0 }}>
    {status}
  </Tag>
);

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

/** One of the three sections of a page: a tinted bar with its title and actions, then its content. */
export const PageSection = ({
  title,
  actions,
  children,
}: {
  title: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) => {
  const { theme } = useDesignSystemTheme();
  return (
    <section
      aria-label={title}
      css={{
        minWidth: 0,
        border: `1px solid ${theme.colors.border}`,
        borderRadius: theme.borders.borderRadiusMd,
        overflow: 'hidden',
      }}
    >
      <div
        css={{
          padding: `${theme.spacing.sm}px ${theme.spacing.md}px`,
          background: theme.colors.backgroundSecondary,
          borderBottom: `1px solid ${theme.colors.border}`,
        }}
      >
        <HeaderRow
          title={
            <Typography.Title level={3} withoutMargins title={title} css={ONE_LINE}>
              {title}
            </Typography.Title>
          }
          actions={actions}
        />
      </div>
      <div css={{ display: 'flex', flexDirection: 'column', gap: theme.spacing.md, padding: theme.spacing.md }}>
        {children}
      </div>
    </section>
  );
};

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

// ===== Tables =====

/** Fixed column widths in px, one per kind of column, so the same kind lines up across tables and pages. */
export const COLUMN_WIDTHS = {
  // The first column of a list: the dataset or release name.
  name: 200,
  version: 120,
  status: 112,
  time: 168,
  size: 96,
  md5: 288,
  units: 260,
  // The last column of a table: its actions, a count or a short name, so the columns before it line up.
  end: 96,
} as const;

/**
 * Props of a fixed-width column; spread them on the header and on every cell of the column. Every column is
 * aligned left, through the design-system align prop, which the table writes as an inline style.
 */
export const getFixedColumn = (width: number) => ({
  css: { flex: `0 0 ${width}px`, alignContent: 'center' },
  align: 'left' as const,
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

/**
 * The design-system table fills its parent's height; a block parent lets it size to its rows. Each table
 * also passes minHeight: 0, since the design system's 100px minimum leaves a gap under a single row.
 */
export const TableBlock = ({ children }: { children: React.ReactNode }) => (
  <div css={{ minWidth: 0, overflowX: 'auto' }}>{children}</div>
);

// The titles line up with the name column of the lists above.
const FIELD_COLUMNS = { title: getFixedColumn(COLUMN_WIDTHS.name), value: getFlexColumn() };

/** One record as a table styled like the others, whose titles form the first column instead of a row. */
export const FieldTable = ({ label, rows }: { label: string; rows: { title: string; value: React.ReactNode }[] }) => {
  const { theme } = useDesignSystemTheme();
  return (
    <TableBlock>
      {/* Without a title row, the first row needs the top rule a title row would draw. */}
      <Table
        aria-label={label}
        css={{ minWidth: 560, minHeight: 0, borderTop: '1px solid var(--table-separator-color)' }}
      >
        {rows.map((row) => (
          <TableRow key={row.title}>
            <TableCell {...FIELD_COLUMNS.title} wrapContent={false}>
              <Typography.Text bold>{row.title}</Typography.Text>
            </TableCell>
            {/* Unwrapped so that tags and identifiers fit; the body size is set here instead. */}
            <TableCell {...FIELD_COLUMNS.value} wrapContent={false}>
              <div css={{ minWidth: 0, fontSize: theme.typography.fontSizeMd }}>{row.value}</div>
            </TableCell>
          </TableRow>
        ))}
      </Table>
    </TableBlock>
  );
};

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

// ===== Lifecycle =====

/** One lifecycle action of a dataset or release; ``<name>`` in the confirmation is the entity's name. */
export interface LifecycleAction {
  label: 'Archive' | 'Unarchive' | 'Delete';
  confirm: string;
  run: (name: string) => Promise<unknown>;
}

/** Run a lifecycle action after confirmation; a failure goes to onError, shown below the bar. */
export const LifecycleButton = ({
  name,
  action,
  disabled,
  onChanged,
  onError,
}: {
  name: string;
  action: LifecycleAction;
  disabled: boolean;
  onChanged: () => void;
  onError: (message?: string) => void;
}) => {
  const [confirming, setConfirming] = useState(false);
  const [running, setRunning] = useState(false);
  const handleConfirmed = async () => {
    setConfirming(false);
    setRunning(true);
    onError(undefined);
    try {
      await action.run(name);
      onChanged();
    } catch (actionError) {
      onError(getErrorMessage(actionError));
    } finally {
      setRunning(false);
    }
  };
  return (
    <>
      <Button
        componentId="mlflow.deeplore.lifecycle"
        danger={action.label !== 'Unarchive'}
        loading={running}
        disabled={running || disabled}
        onClick={() => setConfirming(true)}
      >
        {action.label}
      </Button>
      <Modal
        componentId="mlflow.deeplore.lifecycle.confirm"
        visible={confirming}
        title={`${action.label} ${name}?`}
        okText={action.label}
        cancelText="Cancel"
        onCancel={() => setConfirming(false)}
        onOk={handleConfirmed}
      >
        <p>
          {action.label} {action.confirm.replaceAll('<name>', name)}
        </p>
      </Modal>
    </>
  );
};

// ===== Versions =====

/** One row of a versions table. */
export interface VersionRow {
  version: string;
  changelog: string | null;
  // The release time, or a hint saying why there is none.
  time: number | string;
  // The page's last column: the zip of a release version, who released a dataset version.
  end?: React.ReactNode;
}

const VERSION_COLUMNS = {
  version: getFixedColumn(COLUMN_WIDTHS.version),
  changelog: getFlexColumn(),
  time: getFixedColumn(COLUMN_WIDTHS.time),
  end: getFixedColumn(COLUMN_WIDTHS.end),
};

/** The versions of one entity, newest first; selecting a row shows that version below the table. */
export const VersionsTable = ({
  rows,
  endTitle,
  selectedVersion,
  onSelect,
}: {
  rows: VersionRow[];
  endTitle: string;
  selectedVersion?: string;
  onSelect: (version: string) => void;
}) => {
  const { theme } = useDesignSystemTheme();
  return (
    <TableBlock>
      <Table aria-label="Versions" css={{ minWidth: 560, minHeight: 0 }}>
        <TableRow isHeader>
          <TableHeader componentId="mlflow.deeplore.versions.version" {...VERSION_COLUMNS.version}>
            Version
          </TableHeader>
          <TableHeader componentId="mlflow.deeplore.versions.changelog" {...VERSION_COLUMNS.changelog}>
            Changelog
          </TableHeader>
          <TableHeader componentId="mlflow.deeplore.versions.time" {...VERSION_COLUMNS.time}>
            Release time
          </TableHeader>
          <TableHeader componentId="mlflow.deeplore.versions.end" {...VERSION_COLUMNS.end}>
            {endTitle}
          </TableHeader>
        </TableRow>
        {rows.map((row) => (
          <TableRow
            key={row.version}
            onClick={() => onSelect(row.version)}
            css={getRowStyle(row.version === selectedVersion, theme.colors.actionDefaultBackgroundHover)}
          >
            <TableCell {...VERSION_COLUMNS.version}>
              <KeyButton
                componentId="mlflow.deeplore.versions.select"
                label={row.version}
                selected={row.version === selectedVersion}
                onSelect={() => onSelect(row.version)}
              />
            </TableCell>
            <TableCell {...VERSION_COLUMNS.changelog}>
              {row.changelog ?? <Typography.Hint>No change recorded</Typography.Hint>}
            </TableCell>
            <TableCell {...VERSION_COLUMNS.time}>
              {typeof row.time === 'number' ? (
                <Timestamp ms={row.time} />
              ) : (
                <Typography.Hint>{row.time}</Typography.Hint>
              )}
            </TableCell>
            {/* Unwrapped so that buttons fit; the body size is set here instead of by the table's text. */}
            <TableCell {...VERSION_COLUMNS.end} wrapContent={false}>
              <div css={{ ...ONE_LINE, fontSize: theme.typography.fontSizeMd }}>{row.end}</div>
            </TableCell>
          </TableRow>
        ))}
      </Table>
    </TableBlock>
  );
};

// ===== Release forms =====

// The bumps that the candidates of a dataset (three) or a release (two) stand for, in order.
const BUMPS = ['patch', 'minor', 'major'];

/** Title of a release form: its first version, or a new one. */
export const getReleaseFormTitle = (name: string, first: boolean) =>
  first ? `Release the first version of ${name}` : `Release a new version of ${name}`;

/** Options of the version select: each candidate with the bump it stands for. */
export const getVersionOptions = (nextVersions: string[]) =>
  nextVersions.map((next, index) => ({
    value: next,
    label: `${next} (${nextVersions.length === 1 ? 'first release' : BUMPS.slice(-nextVersions.length)[index]})`,
  }));

/**
 * The version select and the changelog every release form starts with. A dataset change is one line, so
 * its input is single-line; a release changelog may span lines.
 */
export const VersionFields = ({
  page,
  nextVersions,
  version,
  onVersionChange,
  changelog,
  onChangelogChange,
  multiline,
  placeholder,
  disabled,
  describedBy,
}: {
  page: 'datasets' | 'releases';
  nextVersions: string[];
  version?: string;
  onVersionChange: (version: string) => void;
  changelog: string;
  onChangelogChange: (changelog: string) => void;
  multiline: boolean;
  placeholder: string;
  disabled?: boolean;
  describedBy?: string;
}) => {
  const { theme } = useDesignSystemTheme();
  const column = { display: 'flex', flexDirection: 'column', gap: theme.spacing.xs } as const;
  const inputProps = {
    id: `${page}-release-changelog`,
    componentId: `mlflow.${page}.release.changelog`,
    'aria-label': 'Changelog',
    'aria-describedby': describedBy,
    placeholder,
    disabled,
    value: changelog,
  };
  return (
    <div css={{ display: 'flex', gap: theme.spacing.md, alignItems: 'start' }}>
      <div css={{ ...column, flex: '0 0 200px' }}>
        <FieldLabel htmlFor={`${page}-release-version`}>Version</FieldLabel>
        <LegacySelect
          id={`${page}-release-version`}
          aria-label="Version"
          aria-describedby={describedBy}
          value={version}
          options={getVersionOptions(nextVersions)}
          onChange={(value: string) => onVersionChange(value)}
          disabled={disabled}
          css={{ width: '100%' }}
        />
      </div>
      <div css={{ ...column, flex: '1 1 0', minWidth: 0 }}>
        <FieldLabel htmlFor={`${page}-release-changelog`}>Changelog</FieldLabel>
        {multiline ? (
          <Input.TextArea {...inputProps} rows={3} onChange={(event) => onChangelogChange(event.target.value)} />
        ) : (
          <Input {...inputProps} onChange={(event) => onChangelogChange(event.target.value)} />
        )}
      </div>
    </div>
  );
};

/** The body of a release form, inside the versions section that it temporarily replaces. */
export const ReleaseFormBody = ({ children }: { children: React.ReactNode }) => {
  const { theme } = useDesignSystemTheme();
  return (
    <section
      aria-label="Release form"
      css={{ display: 'flex', flexDirection: 'column', gap: theme.spacing.md, minWidth: 0 }}
    >
      {children}
    </section>
  );
};

/** The footer of a form: its buttons, primary first, then one line of status that keeps its place. */
export const FormActions = ({
  children,
  status,
  statusId,
}: {
  children: React.ReactNode;
  status?: string;
  statusId?: string;
}) => {
  const { theme } = useDesignSystemTheme();
  return (
    <div css={{ display: 'flex', alignItems: 'center', gap: theme.spacing.sm, minHeight: 32 }}>
      {children}
      <span role="status" css={{ marginLeft: theme.spacing.sm, minWidth: 0 }}>
        <Typography.Hint id={statusId}>{status}</Typography.Hint>
      </span>
    </div>
  );
};
