import React from 'react';
import { ArrowLeft } from 'lucide-react';
import {
  LENSES,
  type Detail,
  type DetailKind,
  type ExecutionMap,
  type Lens,
  type MapCard,
  type MapEdge,
  type Transaction
} from '@alv/core/executionMap';
import { cn } from '../../lib/utils';
import { fillTemplate } from '../../utils/customLogs/format';
import { Name } from './Name';
import { shareOfUse, usageOf } from './measure';
import type { Words } from './words';

const DETAIL_ORDER: readonly DetailKind[] = [
  'soql',
  'sosl',
  'dml',
  'callout',
  'flowElement',
  'subflow',
  'triggerEvent',
  'received',
  'validationRule',
  'method'
];
const OPEN_DETAILS: ReadonlySet<DetailKind> = new Set(['soql', 'callout']);
const HEADING = 'm-0 pb-1 pt-4 text-[13px] font-semibold';
const LINE = 'grid w-full grid-cols-[minmax(0,1fr)_auto_56px] gap-2 py-1 text-left';

type InspectorProps = {
  words: Words;
  transaction: Transaction;
  map: ExecutionMap;
  card: MapCard;
  account: number;
  lens: Lens;
  onSelect: (node: number | null) => void;
};

function OwnUse({ words, transaction, card, account, lens }: Omit<InspectorProps, 'map' | 'onSelect'>) {
  const t = words.t.inspector;
  const { name } = transaction.accounts[account]!;
  const used = LENSES.filter(option => card.own[option] > 0);
  const caption =
    transaction.accounts.length === 1
      ? t.ownUse
      : name === null
        ? t.ownUseOrg
        : fillTemplate(t.ownUsePackage, { name });
  return (
    <>
      <h3 className={HEADING}>{caption}</h3>
      {used.length ? (
        <table aria-label={caption} className="w-full border-collapse tabular-nums">
          <tbody>
            {used.map(option => {
              const own = card.own[option];
              const inferred = card.inferred[option];
              return (
                <tr key={option} className={cn('border-b border-border/60', option === lens && 'font-semibold')}>
                  <th scope="row" className="py-1 text-left font-[inherit]">
                    {words.t.metrics[option]}
                  </th>
                  <td className="text-right">{words.amount(option, own)}</td>
                  <td className="pl-2 text-right">
                    {words.share(shareOfUse(own, usageOf(transaction, account, option).used))}
                  </td>
                  <td className="pl-2 text-right text-xs font-normal text-muted-foreground">
                    {option === 'cpu' ? t.estimated : inferred > 0 ? words.inferred(option, inferred) : ''}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : (
        <p className="m-0 text-muted-foreground">{t.nothingUsed}</p>
      )}
    </>
  );
}

function Calls({
  title,
  edges,
  end,
  words,
  transaction,
  lens,
  onSelect
}: Pick<InspectorProps, 'words' | 'transaction' | 'lens' | 'onSelect'> & {
  title: string;
  edges: readonly MapEdge[];
  end: 'from' | 'to';
}) {
  if (!edges.length) {
    return null;
  }
  return (
    <>
      <h3 className={HEADING}>{title}</h3>
      <ul className="m-0 list-none p-0 tabular-nums">
        {edges.map(edge => (
          <li key={edge[end]} className="border-b border-border/60">
            <button type="button" className={cn(LINE, 'em-row em-focus')} onClick={() => onSelect(edge[end])}>
              <span className="[overflow-wrap:anywhere]">
                <Name text={words.nameOf(transaction, edge[end])} />
              </span>
              <span className="text-right">{`${words.whole(edge.count)}×`}</span>
              <span className="text-right">{words.amount(lens, edge.total[lens])}</span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

function detailNotes({ rows, time, note, packaged, count }: Detail, transaction: Transaction, words: Words): string {
  const t = words.t.inspector;
  return [
    rows > 0 && words.plural(t.rows, rows),
    time > 0 && words.milliseconds(time / 1e6),
    note && (note.kind === 'text' ? note.text : t[note.kind]),
    ...packaged.map(part => {
      const name = transaction.accounts[part.account]!.name ?? words.t.gauges.org;
      return part.count === count
        ? fillTemplate(t.countsTo, { name })
        : words.plural(t.someCountTo, part.count, { name });
    })
  ]
    .filter(Boolean)
    .join(' · ');
}

function Details({ words, transaction, card }: Pick<InspectorProps, 'words' | 'transaction' | 'card'>) {
  const t = words.t.inspector;
  const all = card.parts.flatMap(({ node }) => transaction.details[node]!.map(detail => ({ node, detail })));
  return DETAIL_ORDER.map(kind => {
    const details = all
      .filter(({ detail }) => detail.kind === kind)
      .sort((a, b) => b.detail.count - a.detail.count || b.detail.time - a.detail.time);
    if (!details.length) {
      return null;
    }
    const total = details.reduce((sum, { detail }) => sum + detail.count, 0);
    return (
      <details key={kind} open={OPEN_DETAILS.has(kind)} className="pt-3">
        <summary className="em-focus cursor-pointer font-semibold">
          {t.details[kind]} <span className="font-normal tabular-nums text-muted-foreground">{words.whole(total)}</span>
        </summary>
        <ul className="m-0 list-none p-0">
          {details.map(({ node, detail }, index) => (
            <li key={index} className="border-b border-border/60 py-1.5">
              <span className="flex justify-between gap-2 text-xs tabular-nums text-muted-foreground">
                <span className="font-semibold text-foreground">{`${words.whole(detail.count)}×`}</span>
                <span className="text-right">{detailNotes(detail, transaction, words)}</span>
              </span>
              <code className="block font-mono text-xs [overflow-wrap:anywhere]">{detail.label ?? t.noText}</code>
              {node === card.node ? null : (
                <span className="text-xs text-muted-foreground">{words.nameOf(transaction, node)}</span>
              )}
            </li>
          ))}
        </ul>
      </details>
    );
  });
}

export function Inspector(props: InspectorProps) {
  const { words, transaction, map, card, account, lens, onSelect } = props;
  const t = words.t.inspector;
  const parts = [...card.parts].sort((a, b) => b.own[lens] - a.own[lens] || b.calls - a.calls);
  const callees = map.edges.filter(({ from }) => from === card.node).sort((a, b) => b.total[lens] - a.total[lens]);
  const errors = new Map<string, number>();
  for (const error of card.errors) {
    const text = transaction.errors[error]!.text ?? words.t.findings.ruleRejected;
    errors.set(text, (errors.get(text) ?? 0) + 1);
  }
  return (
    <section>
      <button
        type="button"
        className="em-focus inline-flex items-center gap-1 pb-2 text-xs text-muted-foreground hover:text-foreground"
        onClick={() => onSelect(null)}
      >
        <ArrowLeft className="h-3 w-3" aria-hidden="true" />
        {t.back}
      </button>
      <p className="m-0 text-xs text-muted-foreground">{words.kind(transaction.nodes[card.node]!)}</p>
      <h2 tabIndex={-1} className="em-focus m-0 text-[15px] font-semibold [overflow-wrap:anywhere]">
        <Name text={words.nameOf(transaction, card.node)} />
      </h2>
      {[...errors].map(([text, count]) => (
        <p key={text} className="log-failure-banner m-0 mt-2 rounded border px-2 py-1.5 [overflow-wrap:anywhere]">
          {count > 1 ? <strong className="tabular-nums">{`${words.whole(count)}× `}</strong> : null}
          {text}
        </p>
      ))}
      <OwnUse words={words} transaction={transaction} card={card} account={account} lens={lens} />
      <h3 className={HEADING}>{t.inside}</h3>
      <ul className="m-0 list-none p-0 tabular-nums">
        {parts.map(part => (
          <li key={part.node} className={cn(LINE, 'border-b border-border/60')}>
            <span className="[overflow-wrap:anywhere]">
              <span className="text-xs text-muted-foreground">{words.shortKind(transaction.nodes[part.node]!)} </span>
              {words.nameOf(transaction, part.node)}
              {part.errors > 0 ? <span className="em-error text-xs"> {words.errors(part.errors)}</span> : null}
            </span>
            <span className="text-right">{`${words.whole(part.calls)}×`}</span>
            <span className="text-right">{part.own[lens] > 0 ? words.amount(lens, part.own[lens]) : ''}</span>
          </li>
        ))}
      </ul>
      <Calls
        title={t.callers}
        edges={map.edges.filter(({ to }) => to === card.node)}
        end="from"
        words={words}
        transaction={transaction}
        lens={lens}
        onSelect={onSelect}
      />
      <Calls
        title={fillTemplate(t.callees, { lens: words.metric(lens, transaction.accounts[account]!) })}
        edges={callees}
        end="to"
        words={words}
        transaction={transaction}
        lens={lens}
        onSelect={onSelect}
      />
      <Details words={words} transaction={transaction} card={card} />
    </section>
  );
}
