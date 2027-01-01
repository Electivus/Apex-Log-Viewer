import React, { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { buildMap, buildSteps, findFindings, type Lens, type MapLevel } from '@alv/core/executionMap';
import { cn } from '../../lib/utils';
import { fillTemplate } from '../../utils/customLogs/format';
import { SearchInput } from '../custom-logs/SearchInput';
import { Button } from '../ui/button';
import { Label } from '../ui/label';
import { Switch } from '../ui/switch';
import { matchingName, stepMatches } from './cardText';
import { CascadeView } from './CascadeView';
import type { CycleEntry } from './cycle';
import type { FindingTarget } from './findingText';
import { FindingsList } from './FindingsList';
import { Gauges } from './Gauges';
import { Inspector } from './Inspector';
import { LanesView } from './LanesView';
import { buildLaunches, launchName } from './launches';
import { MapView } from './MapView';
import { Notices } from './Notices';
import { matchesQuery, normalizeQuery } from './search';
import { Segments } from './Segments';
import type { Words } from './words';

export type ViewKind = 'map' | 'cascade' | 'lanes';

export type ViewChoice = Readonly<{
  view: ViewKind;
  lens: Lens;
  level: MapLevel;
  search: string;
  onlySpending: boolean;
}>;

export const INITIAL_CHOICE: ViewChoice = {
  view: 'map',
  lens: 'soql',
  level: 'entities',
  search: '',
  onlySpending: true
};

const DETAILS = 288;

type TransactionViewProps = {
  words: Words;
  entry: CycleEntry;
  choice: ViewChoice;
  wide: boolean;
  roomy: boolean;
  before: React.ReactNode;
  after: React.ReactNode;
  /** The reader came from a card of another transaction. */
  startsFocused: boolean;
  onChoiceChange: (change: Partial<ViewChoice>) => void;
  onShowTransaction: (logId: string) => void;
};

export function TransactionView(props: TransactionViewProps) {
  const { words, entry, choice, wide, roomy, before, after, startsFocused, onChoiceChange, onShowTransaction } = props;
  const { t } = words;
  const { transaction, log, children } = entry;
  const { view, lens, level, onlySpending } = choice;
  const query = normalizeQuery(choice.search);
  const [account, setAccount] = useState(0);
  const [chosen, setChosen] = useState<number | null>(null);
  const [findingsOpen, setFindingsOpen] = useState(false);
  const findings = useMemo(() => findFindings(transaction), [transaction]);
  const map = useMemo(() => buildMap(transaction, level, account), [transaction, level, account]);
  const launches = useMemo(() => buildLaunches(transaction, map, children), [transaction, map, children]);
  const card = map.cards.find(({ node }) => node === chosen);
  const selected = card?.node ?? null;
  const detailsOpen = wide || findingsOpen || card !== undefined;
  const detailsCover = !wide && view === 'map';

  const detailsRef = useRef<HTMLElement>(null);
  const findingsRef = useRef<HTMLButtonElement>(null);
  /** What opened the details from a view. */
  const openerRef = useRef<Element | null>(null);
  /** The details that had the focus are about to change or close. */
  const focusMoves = useRef(false);
  const moveFocus = () => {
    focusMoves.current = detailsRef.current?.contains(document.activeElement) ?? false;
  };
  useEffect(() => {
    if (!focusMoves.current) {
      return;
    }
    focusMoves.current = false;
    const open = detailsRef.current;
    if (!open) {
      const opener = openerRef.current;
      (opener instanceof HTMLElement && opener.isConnected ? opener : findingsRef.current)?.focus();
    } else if (!open.contains(document.activeElement)) {
      open.querySelector('h2')?.focus();
    }
  });

  const chooseInView = (node: number | null) => {
    openerRef.current = document.activeElement;
    setChosen(node);
  };
  const closeDetails = () => {
    moveFocus();
    setFindingsOpen(false);
    setChosen(null);
  };
  const onEscape = useEffectEvent(closeDetails);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !(event.target instanceof HTMLInputElement)) {
        onEscape();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  const showTarget = (target: FindingTarget) => {
    moveFocus();
    if (target.lens) {
      onChoiceChange({ lens: target.lens });
    }
    if (target.account !== undefined) {
      setAccount(target.account);
    }
    if (target.node !== undefined) {
      const span = transaction.spans.findIndex(({ node }) => node === target.node);
      setChosen(map.cardOf[span] ?? null);
    }
  };

  const steps = useMemo(
    () => (view === 'cascade' ? buildSteps(transaction, lens, account) : []),
    [view, transaction, lens, account]
  );
  const matches = useMemo(() => {
    if (!query) {
      return 0;
    }
    if (view === 'cascade') {
      return steps.filter(step => stepMatches(step, transaction, words, query)).length;
    }
    const cards = map.cards.filter(candidate => matchingName(candidate, transaction, words, query) !== null);
    const marked = view === 'map' ? launches.filter(launch => matchesQuery(launchName(launch, words), query)) : [];
    return cards.length + marked.length;
  }, [query, view, transaction, map, launches, steps, words]);

  const details = detailsOpen ? (
    <aside
      ref={detailsRef}
      aria-label={t.inspector.label}
      style={{ width: DETAILS }}
      className={cn(
        'relative max-w-[85%] shrink-0 overflow-auto [contain:size] border-l border-border bg-background px-3 py-2',
        detailsCover && 'absolute inset-y-0 right-0 z-10 shadow-lg'
      )}
    >
      {wide ? null : (
        <Button
          variant="ghost"
          size="icon"
          className="absolute right-1 top-1"
          aria-label={t.inspector.close}
          title={t.inspector.close}
          onClick={closeDetails}
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </Button>
      )}
      {card ? (
        <Inspector
          key={card.node}
          words={words}
          transaction={transaction}
          map={map}
          card={card}
          account={account}
          lens={lens}
          onSelect={node => {
            moveFocus();
            setFindingsOpen(node === null);
            setChosen(node);
          }}
        />
      ) : (
        <>
          <FindingsList words={words} transaction={transaction} findings={findings} onChoose={showTarget} />
          {roomy ? null : <Notices words={words} transaction={transaction} />}
        </>
      )}
      <p className="m-0 pt-4 text-xs text-muted-foreground [overflow-wrap:anywhere]">
        {log.fileName}
        <br />
        {fillTemplate(t.inspector.file, {
          size: words.size(log.sizeBytes),
          events: words.plural(t.inspector.events, transaction.events)
        })}
      </p>
    </aside>
  ) : null;

  const shared = { words, transaction, map, account, lens, query, selected };
  return (
    <>
      <main className="flex min-w-0 flex-1 flex-col">
        <Gauges
          words={words}
          transaction={transaction}
          account={account}
          lens={lens}
          compact={!roomy}
          onAccountChange={setAccount}
          onLensChange={next => onChoiceChange({ lens: next })}
        />
        <Notices words={words} transaction={transaction} compact={!roomy} />
        <div
          className={cn(
            'flex shrink-0 flex-wrap items-center border-b border-border',
            roomy ? 'gap-x-3 gap-y-1.5 px-3 py-1.5' : 'gap-x-2 gap-y-1 px-2 py-1'
          )}
        >
          {before}
          <Segments
            label={t.views.label}
            value={view}
            onChange={next => onChoiceChange({ view: next })}
            options={[
              { value: 'map', label: t.views.map },
              { value: 'cascade', label: t.views.cascade },
              { value: 'lanes', label: t.views.lanes }
            ]}
          />
          {view === 'cascade' ? (
            <div className="flex items-center gap-2">
              <Switch
                id="only-spending"
                checked={onlySpending}
                onCheckedChange={checked => onChoiceChange({ onlySpending: checked })}
              />
              <Label htmlFor="only-spending" className="cursor-pointer text-xs font-normal">
                {fillTemplate(t.cascade.onlySpending, {
                  lens: words.metric(lens, transaction.accounts[account]!)
                })}
              </Label>
            </div>
          ) : (
            <Segments
              label={t.level.label}
              value={level}
              onChange={next => onChoiceChange({ level: next })}
              options={[
                { value: 'entities', label: t.level.entities },
                { value: 'classes', label: t.level.classes }
              ]}
            />
          )}
          <SearchInput
            value={choice.search}
            onChange={search => onChoiceChange({ search })}
            label={t.search.label}
            placeholder={t.search.label}
            clearLabel={t.search.clear}
            className={roomy ? 'w-60' : 'min-w-24 max-w-60 flex-1'}
          />
          <span role="status" className="text-xs tabular-nums text-muted-foreground empty:sr-only">
            {query ? words.plural(t.search.matches, matches) : ''}
          </span>
          {wide ? null : (
            <Button
              ref={findingsRef}
              variant="outline"
              size="sm"
              className="ml-auto"
              aria-expanded={findingsOpen && !card}
              title={t.findings.title}
              onClick={() => {
                openerRef.current = null;
                setFindingsOpen(card !== undefined || !findingsOpen);
                setChosen(null);
              }}
            >
              <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
              {words.plural(t.findings.toggle, findings.length)}
            </Button>
          )}
          {after}
        </div>
        {/* Its content does not count, so a panel with no room for the least height scrolls and a tall list does not. */}
        <div className="relative flex min-h-44 flex-1 [contain:size]">
          <div className="flex min-w-0 flex-1 flex-col">
            {view === 'map' ? (
              <MapView
                key={level}
                {...shared}
                covered={detailsCover && detailsOpen ? DETAILS : 0}
                launches={launches}
                startsFocused={startsFocused}
                onSelect={chooseInView}
                onShowTransaction={onShowTransaction}
              />
            ) : view === 'cascade' ? (
              <CascadeView {...shared} steps={steps} onlySpending={onlySpending} onSelect={chooseInView} />
            ) : (
              <LanesView {...shared} onSelect={chooseInView} />
            )}
          </div>
          {wide ? null : details}
        </div>
      </main>
      {wide ? details : null}
    </>
  );
}
