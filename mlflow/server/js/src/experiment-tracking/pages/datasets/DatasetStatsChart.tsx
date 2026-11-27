/**
 * Statistics card of one dataset: a bar chart per chart name of the stats.json snapshot, one shown at a time.
 * Naming: get* derives chart data in memory.
 */
import { useState } from 'react';
import { SegmentedControlButton, SegmentedControlGroup, useDesignSystemTheme } from '@databricks/design-system';
import { RUNS_COLOR_PALETTE } from '../../../common/color-palette';
import { LazyPlot } from '../../components/LazyPlot';
import type { DatasetStatsRecord } from './datasetsApi';

// Share of one version's slot on the x axis that its bars fill.
const GROUP_WIDTH = 0.8;

/** Chart names in order of first appearance across the records. */
export const getStatsChartNames = (records: DatasetStatsRecord[]) => [
  ...new Set(records.flatMap((record) => Object.keys(record.stats))),
];

/**
 * Plotly traces of one chart: per statistic a bar for every version and a line through the bars.
 * Versions sit at integer x positions and bars are placed by hand, so the line meets each bar's center.
 * A version without the statistic gets null, which leaves its bar and that stretch of the line empty.
 */
export const getStatsTraces = (records: DatasetStatsRecord[], chart: string) => {
  const statistics = [...new Set(records.flatMap((record) => Object.keys(record.stats[chart] ?? {})))];
  const width = GROUP_WIDTH / statistics.length;
  return statistics.flatMap((statistic, index) => {
    const x = records.map((_, position) => position + (index - (statistics.length - 1) / 2) * width);
    const y = records.map((record) => record.stats[chart]?.[statistic] ?? null);
    const color = RUNS_COLOR_PALETTE[index % RUNS_COLOR_PALETTE.length];
    return [
      {
        type: 'bar',
        name: statistic,
        legendgroup: statistic,
        x,
        y,
        width,
        marker: { color, opacity: 0.7 },
        customdata: records.map((record) => record.version),
        hovertemplate: `%{customdata}<br>${statistic}: %{y}<extra></extra>`,
      },
      {
        type: 'scatter',
        mode: 'lines+markers',
        name: statistic,
        legendgroup: statistic,
        showlegend: false,
        x,
        y,
        connectgaps: false,
        line: { color, width: 2 },
        marker: { color, size: 7 },
        hoverinfo: 'skip',
      },
    ];
  });
};

/** The charts of a stats.json snapshot; the buttons above the plot switch between them. */
export const DatasetStatsChart = ({ records }: { records: DatasetStatsRecord[] }) => {
  const { theme } = useDesignSystemTheme();
  const charts = getStatsChartNames(records);
  const [selected, setSelected] = useState(charts[0]);
  const chart = charts.includes(selected) ? selected : charts[0];
  return (
    <>
      <SegmentedControlGroup
        componentId="mlflow.datasets.stats.chart"
        name="Statistics chart"
        value={chart}
        onChange={({ target }) => setSelected(target.value)}
      >
        {charts.map((name) => (
          <SegmentedControlButton key={name} value={name}>
            {name}
          </SegmentedControlButton>
        ))}
      </SegmentedControlGroup>
      <LazyPlot
        css={{ width: '100%', height: 360 }}
        data={getStatsTraces(records, chart)}
        layout={{
          autosize: true,
          margin: { t: 16, r: 16, b: 48, l: 72 },
          barmode: 'overlay',
          hovermode: 'closest',
          showlegend: true,
          legend: { orientation: 'h', y: -0.2 },
          paper_bgcolor: 'transparent',
          plot_bgcolor: 'transparent',
          font: { color: theme.colors.textPrimary },
          xaxis: {
            title: { text: 'Version' },
            tickmode: 'array',
            tickvals: records.map((_, position) => position),
            ticktext: records.map((record) => record.version),
            range: [-0.5, records.length - 0.5],
            fixedrange: true,
          },
          yaxis: { title: { text: 'Count' }, rangemode: 'tozero', gridcolor: theme.colors.border },
        }}
        config={{ displayModeBar: false, responsive: true }}
        useResizeHandler
      />
    </>
  );
};
