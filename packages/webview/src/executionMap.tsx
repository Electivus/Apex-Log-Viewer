import React, { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { FileText, RotateCw } from 'lucide-react';
import type {
  ExecutionMapFromWebviewMessage,
  ExecutionMapLog,
  ExecutionMapToWebviewMessage
} from '@alv/protocol/executionMapMessages';
import { CycleTree } from './components/execution-map/CycleTree';
import { CycleToggle } from './components/execution-map/CycleToggle';
import { findInCycle, missingLaunches } from './components/execution-map/cycle';
import { INITIAL_CHOICE, TransactionView, type ViewChoice } from './components/execution-map/TransactionView';
import { useCycle, useOpenedLog } from './components/execution-map/useExecutionMapLogs';
import { TALL, usePanelFits, WIDE } from './components/execution-map/usePanelFits';
import { createWords } from './components/execution-map/words';
import { Button } from './components/ui/button';
import { getMessages } from './i18n';
import { fillTemplate } from './utils/customLogs/format';
import type { MessageBus, VsCodeWebviewApi } from './vscodeApi';
import { getDefaultMessageBus, getDefaultVsCodeApi } from './vscodeApi';

type NearbyLogs = Extract<ExecutionMapToWebviewMessage, { type: 'executionMapNearby' }>;

export interface ExecutionMapAppProps {
  vscode: VsCodeWebviewApi<ExecutionMapFromWebviewMessage>;
  messageBus: MessageBus | undefined;
  fetchImpl: typeof fetch;
}

export function ExecutionMapApp({ vscode, messageBus, fetchImpl }: ExecutionMapAppProps) {
  const [locale, setLocale] = useState(() => document.documentElement.lang || 'en');
  const [opened, setOpened] = useState<ExecutionMapLog | undefined>(undefined);
  const [nearby, setNearby] = useState<NearbyLogs | undefined>(undefined);
  const [attempt, setAttempt] = useState(0);
  const [choice, setChoice] = useState<ViewChoice>(INITIAL_CHOICE);
  const [shownLogId, setShownLogId] = useState<string | undefined>(undefined);
  const [asked, setAsked] = useState(false);
  const [cycleChoice, setCycleChoice] = useState<boolean | null>(null);
  const wide = usePanelFits(WIDE);
  const roomy = usePanelFits(WIDE, TALL);
  const openedState = useOpenedLog(opened, fetchImpl, attempt);
  const read = openedState.status === 'ready' ? openedState.read : undefined;
  const { cycle, progress } = useCycle(read, nearby?.nearby, fetchImpl);

  const receive = useEffectEvent((message: ExecutionMapToWebviewMessage | undefined) => {
    if (message?.type === 'executionMapInit') {
      setLocale(message.locale);
      if (message.opened.uri !== opened?.uri) {
        setOpened(message.opened);
        setNearby(undefined);
        setShownLogId(undefined);
        setAsked(false);
      }
    } else if (message?.type === 'executionMapNearby') {
      setNearby(message);
      setAsked(false);
    }
  });
  useEffect(() => {
    const onMessage = (event: Event) => receive((event as MessageEvent<ExecutionMapToWebviewMessage | undefined>).data);
    messageBus?.addEventListener('message', onMessage);
    vscode.postMessage({ type: 'executionMapReady' });
    return () => messageBus?.removeEventListener('message', onMessage);
  }, [messageBus, vscode]);

  const words = useMemo(() => createWords(locale, getMessages(locale).executionMap), [locale]);
  const { t } = words;
  const shown =
    cycle && opened && (findInCycle(cycle, shownLogId ?? opened.logId) ?? findInCycle(cycle, opened.logId) ?? cycle);
  const title = shown ? words.title(shown.transaction) : (opened?.fileName ?? '');
  const openLogId = shown?.log.logId ?? opened?.logId;

  const toggleRef = useRef<HTMLButtonElement>(null);
  const cycleCloses = useRef(false);
  useEffect(() => {
    if (cycleCloses.current) {
      cycleCloses.current = false;
      toggleRef.current?.focus();
    }
  });
  const closeCycle = () => {
    cycleCloses.current = true;
    setCycleChoice(false);
  };
  const [cameFromCard, setCameFromCard] = useState(false);
  const showTransaction = (logId: string, fromCard: boolean) => {
    setShownLogId(logId);
    setCameFromCard(fromCard);
  };

  const unmatched = cycle ? missingLaunches(cycle) : 0;
  const missing = progress && progress.done === progress.total ? unmatched : 0;
  const hasMore = unmatched > 0 || (cycle !== undefined && cycle.children.length > 0);
  const cycleOpen = cycleChoice ?? (wide && hasMore);
  const cycleToggle = cycle && (
    <CycleToggle
      buttonRef={toggleRef}
      words={words}
      cycle={cycle}
      missing={missing}
      open={cycleOpen}
      onToggle={() => setCycleChoice(!cycleOpen)}
    />
  );
  const openLog = openLogId ? (
    <Button
      variant="outline"
      size="sm"
      title={t.openLog}
      aria-label={t.openLog}
      onClick={() => vscode.postMessage({ type: 'executionMapOpenLog', logId: openLogId })}
    >
      <FileText className="h-3.5 w-3.5" aria-hidden="true" />
      {roomy || !shown ? t.openLog : null}
    </Button>
  ) : null;

  return (
    <div className="relative flex h-screen flex-col overflow-x-hidden overflow-y-auto bg-background text-foreground">
      <header
        className={roomy || !shown ? 'flex shrink-0 items-center gap-2 border-b border-border px-3 py-1' : 'sr-only'}
      >
        <h1 className="m-0 shrink-0 text-[13px] font-semibold">{t.title}</h1>
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground" title={title}>
          {title}
        </span>
        {roomy ? cycleToggle : null}
        {roomy || !shown ? openLog : null}
      </header>
      {openedState.status === 'loading' ? (
        <p role="status" className="m-0 px-3 py-2 text-muted-foreground">
          {t.loading}
        </p>
      ) : openedState.status === 'failed' ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 px-3 py-2">
          <span className="text-destructive">{fillTemplate(t.loadFailed, { error: openedState.error })}</span>
          <Button variant="outline" size="sm" onClick={() => setAttempt(previous => previous + 1)}>
            <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
            {t.retry}
          </Button>
        </div>
      ) : openedState.status === 'unreadable' ? (
        <div role="alert" className="px-3 py-2">
          <p className="m-0 text-destructive">{t.unreadable}</p>
          <p className="m-0 pt-1 text-muted-foreground">{t.unreadableHint}</p>
        </div>
      ) : cycle && opened && shown ? (
        <div className="relative flex flex-1">
          {cycleOpen ? (
            <CycleTree
              words={words}
              cycle={cycle}
              openedLogId={opened.logId}
              shownLogId={shown.log.logId}
              progress={progress}
              omitted={nearby?.omitted ?? 0}
              missing={missing}
              download={{
                state: asked ? 'asked' : nearby?.canDownload ? 'offered' : 'none',
                ask: () => {
                  setAsked(true);
                  vscode.postMessage({ type: 'executionMapDownloadNearby' });
                }
              }}
              onShow={logId => {
                showTransaction(logId, false);
                if (!wide) {
                  closeCycle();
                }
              }}
              onClose={wide ? null : closeCycle}
            />
          ) : null}
          <TransactionView
            key={shown.log.uri}
            words={words}
            entry={shown}
            choice={choice}
            wide={wide}
            roomy={roomy}
            before={roomy ? null : cycleToggle}
            after={roomy ? null : openLog}
            onChoiceChange={change => setChoice(previous => ({ ...previous, ...change }))}
            startsFocused={cameFromCard}
            onShowTransaction={logId => showTransaction(logId, true)}
          />
        </div>
      ) : null}
    </div>
  );
}

export function mountExecutionMapApp(container: HTMLElement) {
  const root = createRoot(container);
  const vscode = getDefaultVsCodeApi<ExecutionMapFromWebviewMessage>();
  root.render(
    <ExecutionMapApp vscode={vscode} messageBus={getDefaultMessageBus()} fetchImpl={(...args) => fetch(...args)} />
  );
  return root;
}

const host = document.getElementById('root');
if (host) {
  mountExecutionMapApp(host);
}
