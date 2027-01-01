import { Graph, layout as arrange, type EdgeLabel, type GraphLabel, type NodeLabel } from '@dagrejs/dagre';
import type { ExecutionMap, MapEdge } from '@alv/core/executionMap';
import type { Launch } from './launches';

export const CARD = { width: 240, height: 132 } as const;
const LAUNCH_HEIGHT = 112;
const LABEL_HEIGHT = 36;
const LABEL_CHARACTER = { right: 7.5, down: 11.5 } as const;
const LABEL_DROP = 6;
const ARROW_ROOM = 16;

export type Point = Readonly<{ x: number; y: number }>;
export type Size = Readonly<{ width: number; height: number }>;
export type Box = Point & Size;

export type Flow = 'right' | 'down';

export type MapLayout = Readonly<{
  flow: Flow;
  size: Size;
  boxes: ReadonlyMap<number | string, Box>;
  edges: readonly Readonly<{ edge: MapEdge; points: readonly Point[]; label: Point }>[];
  launches: readonly Readonly<{ launch: Launch; points: readonly Point[]; label: Point }>[];
}>;

export const callsOf = (edge: MapEdge) =>
  [edge.operations.join(', '), edge.count > 1 || !edge.operations.length ? `${edge.count}×` : '']
    .filter(Boolean)
    .join(' ');

export function layoutMap(map: ExecutionMap, launches: readonly Launch[], flow: Flow): MapLayout {
  const graph = new Graph<GraphLabel, NodeLabel, EdgeLabel>({ multigraph: true });
  const right = flow === 'right';
  const label = (width: number): EdgeLabel => ({
    width: width + (right ? ARROW_ROOM : 0),
    height: LABEL_HEIGHT + (right ? 0 : ARROW_ROOM),
    labelpos: right ? 'c' : 'r',
    labeloffset: 4
  });
  graph.setGraph({
    rankdir: right ? 'LR' : 'TB',
    nodesep: 22,
    ranksep: right ? 36 : 20,
    marginx: 16,
    marginy: 16
  });
  for (const { node } of map.cards) {
    graph.setNode(String(node), { ...CARD });
  }
  for (const { id } of launches) {
    graph.setNode(id, { width: CARD.width, height: LAUNCH_HEIGHT });
  }
  const edgeId = (edge: MapEdge) => `${edge.from}>${edge.to}`;
  for (const edge of map.edges) {
    const width = Math.max(40, callsOf(edge).length * LABEL_CHARACTER[flow]);
    graph.setEdge(String(edge.from), String(edge.to), label(width), edgeId(edge));
  }
  for (const { id, from } of launches) {
    graph.setEdge(String(from), id, label(24), id);
  }
  arrange(graph);

  const boxOf = (key: string): Box => {
    const { x = 0, y = 0, width, height } = graph.node(key)!;
    return { x: x - width / 2, y: y - height / 2, width, height };
  };
  const lineOf = (from: string, to: string, name: string) => {
    const { points = [], x = 0, y = 0, width = 0 } = graph.edge(from, to, name)!;
    const source = boxOf(from);
    const target = boxOf(to);
    const start = right
      ? { x: source.x + source.width, y: source.y + source.height / 2 }
      : { x: source.x + source.width / 2, y: source.y + source.height };
    const end = right
      ? { x: target.x, y: target.y + target.height / 2 }
      : { x: target.x + target.width / 2, y: target.y };
    const ahead = right ? start.x < end.x : start.y < end.y;
    return {
      points: ahead ? [start, ...points.slice(1, -1), end] : points,
      label: right ? { x, y } : { x: x - width / 2, y: y + LABEL_DROP }
    };
  };
  const { width = 0, height = 0 } = graph.graph()!;
  return {
    flow,
    size: { width, height },
    boxes: new Map<number | string, Box>([
      ...map.cards.map(({ node }) => [node, boxOf(String(node))] as const),
      ...launches.map(({ id }) => [id, boxOf(id)] as const)
    ]),
    edges: map.edges.map(edge => ({ edge, ...lineOf(String(edge.from), String(edge.to), edgeId(edge)) })),
    launches: launches.map(launch => ({ launch, ...lineOf(String(launch.from), launch.id, launch.id) }))
  };
}

export function curveThrough(points: readonly Point[], gap: number, flow: Flow): { path: string; angle: number } {
  const last = points.length - 1;
  const right = flow === 'right';
  const back = right ? points[last]!.x < points[last - 1]!.x : points[last]!.y < points[last - 1]!.y;
  const short = back ? gap : -gap;
  let path = `M${points[0]!.x},${points[0]!.y}`;
  for (let i = 1; i <= last; i++) {
    const from = points[i - 1]!;
    const point = points[i]!;
    const x = point.x + (right && i === last ? short : 0);
    const y = point.y + (!right && i === last ? short : 0);
    path += right
      ? ` C${(from.x + x) / 2},${from.y} ${(from.x + x) / 2},${y} ${x},${y}`
      : ` C${from.x},${(from.y + y) / 2} ${x},${(from.y + y) / 2} ${x},${y}`;
  }
  return { path, angle: (right ? 0 : 90) + (back ? 180 : 0) };
}

export type Direction = 'left' | 'right' | 'up' | 'down';

export function neighborOf(
  boxes: MapLayout['boxes'],
  from: number | string,
  direction: Direction
): number | string | undefined {
  const start = boxes.get(from);
  if (!start) {
    return undefined;
  }
  const horizontal = direction === 'left' || direction === 'right';
  const sign = direction === 'left' || direction === 'up' ? -1 : 1;
  let best: { key: number | string; distance: number } | undefined;
  for (const [key, box] of boxes) {
    const dx = box.x + box.width / 2 - (start.x + start.width / 2);
    const dy = box.y + box.height / 2 - (start.y + start.height / 2);
    const ahead = sign * (horizontal ? dx : dy);
    if (key === from || ahead < 1) {
      continue;
    }
    const distance = ahead + 2 * Math.abs(horizontal ? dy : dx);
    if (!best || distance < best.distance) {
      best = { key, distance };
    }
  }
  return best?.key;
}
