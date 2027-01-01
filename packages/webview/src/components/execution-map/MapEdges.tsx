import React from 'react';
import type { ExecutionMap, Lens, Transaction } from '@alv/core/executionMap';
import { cn } from '../../lib/utils';
import { fillTemplate } from '../../utils/customLogs/format';
import { callsOf, curveThrough, type Flow, type MapLayout, type Point } from './mapLayout';
import { shareOfUse, usageOf } from './measure';
import type { Words } from './words';

function Arrow({
  flow,
  points,
  label,
  lines,
  title,
  width,
  className
}: {
  flow: Flow;
  points: readonly Point[];
  label: Point;
  lines: readonly string[];
  title: string;
  width: number;
  className?: string;
}) {
  const size = 5 + width * 0.7;
  const { path, angle } = curveThrough(points, size, flow);
  const end = points[points.length - 1]!;
  const labelX = label.x + (flow === 'down' ? width / 2 : 0);
  return (
    <g className={cn('em-edge', className)}>
      <title>{title}</title>
      <path d={path} strokeWidth={width} />
      <path
        className="em-edge-head"
        d={`M0,0 L${-size * 1.5},${size * 0.8} L${-size * 1.5},${-size * 0.8} Z`}
        transform={`translate(${end.x},${end.y}) rotate(${angle})`}
      />
      <text x={labelX} y={label.y}>
        {lines.map((line, index) => (
          <tspan key={index} x={labelX} dy={index ? '1.15em' : lines.length > 1 ? '-0.2em' : '0.35em'}>
            {line}
          </tspan>
        ))}
      </text>
    </g>
  );
}

export function MapEdges({
  words,
  layout,
  map,
  transaction,
  account,
  lens,
  selected
}: {
  words: Words;
  layout: MapLayout;
  map: ExecutionMap;
  transaction: Transaction;
  account: number;
  lens: Lens;
  selected: number | null;
}) {
  const { used } = usageOf(transaction, account, lens);
  const metric = words.metric(lens, transaction.accounts[account]!);
  const isSelected = selected !== null && map.cards.some(({ node }) => node === selected);
  const isApart = (...ends: number[]) => isSelected && !ends.includes(selected);
  return (
    <svg
      aria-hidden="true"
      width={layout.size.width}
      height={layout.size.height}
      className={cn('absolute inset-0 overflow-visible', layout.flow === 'down' && 'em-edges-down')}
    >
      {layout.edges.map(({ edge, points, label }) => {
        const share = shareOfUse(edge.total[lens], used);
        const value = words.amount(lens, edge.total[lens]);
        return (
          <Arrow
            key={`${edge.from}>${edge.to}`}
            flow={layout.flow}
            points={points}
            label={label}
            lines={[callsOf(edge), ...(edge.total[lens] > 0 ? [value] : [])]}
            title={fillTemplate(words.t.map.edge, {
              from: words.nameOf(transaction, edge.from),
              to: words.nameOf(transaction, edge.to),
              calls: words.plural(words.t.map.calls, edge.count),
              value,
              lens: metric
            })}
            width={1.25 + share * 8}
            className={cn(share > 0.005 && 'em-edge-used', isApart(edge.from, edge.to) && 'em-dim')}
          />
        );
      })}
      {layout.launches.map(({ launch, points, label }) => (
        <Arrow
          key={launch.id}
          flow={layout.flow}
          points={points}
          label={label}
          lines={launch.count > 1 ? [`${launch.count}×`] : []}
          title={words.t.map.launches}
          width={1.25}
          className={cn('em-edge-launch', isApart(launch.from) && 'em-dim')}
        />
      ))}
    </svg>
  );
}
