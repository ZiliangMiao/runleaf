/**
 * Statistics card of one dataset: a bar chart per chart name of the stats.json snapshot, one shown at a time.
 * Naming: get* derives chart data in memory.
 */
import { useState } from 'react';
import { SegmentedControlButton, SegmentedControlGroup, useDesignSystemTheme } from '@databricks/design-system';
import { RUNS_COLOR_PALETTE } from '../../../common/color-palette';
import { LazyPlot } from '../../components/LazyPlot';
import type { DatasetStatsRecord } from './datasetsApi';

/** Records newest first, so the latest stats.json record sets the order of charts and statistics. */
const getNewestFirst = (records: DatasetStatsRecord[]) => [...records].reverse();

/** Chart names in the key order of the latest record, then those only older records have. */
export const getStatsChartNames = (records: DatasetStatsRecord[]) => [
  ...new Set(getNewestFirst(records).flatMap((record) => Object.keys(record.stats))),
];

/**
 * Plotly traces of one chart: one bar trace per statistic, holding a bar for every version.
 * The two-level x value (statistic, version) clusters the bars by statistic and labels each bar with its version.
 * A version without the statistic gets null, which keeps its slot in the cluster and leaves the bar empty.
 * A hidden statistic keeps its legend item but carries no data, so the x axis drops its cluster.
 */
export const getStatsTraces = (records: DatasetStatsRecord[], chart: string, hidden: string[]) => {
  const statistics = [
    ...new Set(getNewestFirst(records).flatMap((record) => Object.keys(record.stats[chart] ?? {}))),
  ];
  const versions = records.map((record) => record.version);
  return statistics.map((statistic, index) => ({
    type: 'bar',
    name: statistic,
    ...(hidden.includes(statistic)
      ? { visible: 'legendonly', x: [[null], [null]], y: [null] }
      : {
          x: [versions.map(() => statistic), versions],
          y: records.map((record) => record.stats[chart]?.[statistic] ?? null),
        }),
    marker: { color: RUNS_COLOR_PALETTE[index % RUNS_COLOR_PALETTE.length], opacity: 0.7 },
    hovertemplate: `%{x[1]}<br>${statistic}: %{y}<extra></extra>`,
  }));
};

/**
 * The charts of a stats.json snapshot; the buttons above the plot switch between them.
 * A click on a legend item hides or restores that statistic's cluster.
 */
export const DatasetStatsChart = ({ records }: { records: DatasetStatsRecord[] }) => {
  const { theme } = useDesignSystemTheme();
  const charts = getStatsChartNames(records);
  const [selected, setSelected] = useState(charts[0]);
  const chart = charts.includes(selected) ? selected : charts[0];
  const [hidden, setHidden] = useState<string[]>([]);
  return (
    <>
      <SegmentedControlGroup
        componentId="mlflow.datasets.stats.chart"
        name="Statistics chart"
        value={chart}
        onChange={({ target }) => {
          setSelected(target.value);
          setHidden([]);
        }}
      >
        {charts.map((name) => (
          <SegmentedControlButton key={name} value={name}>
            {name}
          </SegmentedControlButton>
        ))}
      </SegmentedControlGroup>
      <LazyPlot
        css={{ width: '100%', height: 360 }}
        data={getStatsTraces(records, chart, hidden)}
        layout={{
          autosize: true,
          margin: { t: 16, r: 16, b: 72, l: 72 },
          barmode: 'overlay',
          // Hovering anywhere in a bar's column shows its value, so a bar dwarfed by another statistic is still readable.
          hovermode: 'x',
          showlegend: true,
          legend: { orientation: 'h', y: -0.3 },
          paper_bgcolor: 'transparent',
          plot_bgcolor: 'transparent',
          font: { color: theme.colors.textPrimary },
          xaxis: { type: 'multicategory', fixedrange: true, dividercolor: theme.colors.border },
          yaxis: { title: { text: 'Count' }, rangemode: 'tozero', gridcolor: theme.colors.border },
        }}
        config={{ displayModeBar: false, responsive: true }}
        useResizeHandler
        // Returning false stops Plotly's own toggle, which would keep the hidden cluster's slot on the x axis.
        onLegendClick={({ data, curveNumber }: { data: { name: string }[]; curveNumber: number }) => {
          const statistic = data[curveNumber].name;
          // react-plotly.js keeps the first handler it was given, so the current state is read in the updater.
          setHidden((current) =>
            current.includes(statistic) ? current.filter((name) => name !== statistic) : [...current, statistic],
          );
          return false;
        }}
        onLegendDoubleClick={() => false}
      />
    </>
  );
};
