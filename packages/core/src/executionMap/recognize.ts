import type { DispatchKind, EntryKind } from './contracts.js';
import { afterPrefix, objectKey } from './text.js';

export function launchOf(text: string): DispatchKind | null {
  if (calls(text, 'System.enqueueJob')) {
    return 'queueable';
  }
  if (calls(text, 'Database.executeBatch')) {
    return 'batch';
  }
  return calls(text, 'System.schedule') ? 'scheduled' : null;
}

/** Whether the text of a `SYSTEM_METHOD_ENTRY` is of this method. `System.schedule` can go on to `System.scheduleBatch`. */
export function calls(text: string, method: string): boolean {
  const after = afterPrefix(text, method);
  return after !== null && !/^\w/.test(after);
}

/** `OrderTrigger on Order trigger event BeforeInsert` */
export function triggerUnit(text: string): { trigger: string; object: string; event: string } | null {
  const match = /^(\S+) on (\S+) trigger event (\w+)/.exec(text);
  return match && { trigger: match[1]!, object: match[2]!, event: match[3]! };
}

/** The event that a trigger can be of, without its suffix. An event is only inserted, and its triggers run after that. */
export function eventOf({ object, event }: { object: string; event: string }): string | null {
  const key = objectKey(object);
  return event === 'AfterInsert' && (key === object || /__e$/i.test(object)) ? key : null;
}

/** `Validation:Order` */
export function automationUnit(text: string): { kind: 'flow' | 'validation' | 'workflow'; object: string } | null {
  const match = /^(Flow|Validation|Workflow):(\w+)/.exec(text);
  return match && { kind: match[1]!.toLowerCase() as 'flow' | 'validation' | 'workflow', object: match[2]! };
}

export type ApexUnit =
  | Readonly<{ kind: 'method' | 'job'; className: string; method: string | null }>
  | Readonly<{ kind: 'page' | 'other'; name: string }>
  | Readonly<{ kind: 'anonymous' }>;

/** What runs in a code unit that is no trigger and no automation. */
export function apexUnit(text: string): ApexUnit {
  if (text.startsWith('execute_anonymous')) {
    return { kind: 'anonymous' };
  }
  const page = /^VF: \/(?:apex\/)?([^?]+)/.exec(text);
  if (page) {
    return { kind: 'page', name: page[1]! };
  }
  const method =
    // Of a Lightning component: `apex://OrderController/ACTION$save`
    /^\w+:\/\/([\w.]+)\/ACTION\$(\w+)/.exec(text) ??
    // Of a page: `OrderController invoke(save)`, `OrderController get(orders)` or `OrderController <init>`
    /^(?:VFRemote: )?([\w.]+) (?:<init>|\w+\((\w+)\))/.exec(text) ??
    /^([\w.]+)\.(\w+)\(/.exec(text);
  if (method) {
    return { kind: 'method', className: method[1]!, method: method[2] ?? null };
  }
  return /^[\w.]+$/.test(text) ? { kind: 'job', className: text, method: null } : { kind: 'other', name: text };
}

const JOBS: ReadonlyMap<string, EntryKind> = new Map([
  ['Queueable', 'queueable'],
  ['Batchable', 'batch'],
  ['Schedulable', 'scheduled'],
  ['Finalizer', 'apex']
]);

/** What a job is, from the method that the platform calls: `OrderJob.execute(System.QueueableContext)`. */
export function jobOf(signature: string): EntryKind | null {
  const context = /\.(?:start|execute|finish)\((?:\w+\.)?(\w+)Context\b/.exec(signature);
  return JOBS.get(context?.[1] ?? '') ?? null;
}

/** `System.debug('IP_START <name>')` */
export function procedureInDebug(text: string): string | null {
  return /IP_START (\w+)/.exec(text)?.[1] ?? null;
}

/** `|ipName|"Type_SubType"`: a variable whose name has `ip` or `proc` and whose value looks like a key. */
export function procedureInAssignment(line: string): string | null {
  const fields = line.split('|');
  for (let i = 1; i < fields.length - 1; i++) {
    const variable = fields[i]!.replace(/^this\./i, '');
    if (/^\w*$/.test(variable) && /ip|proc/i.test(variable)) {
      const key = /^"(\w+)"/.exec(fields[i + 1]!)?.[1];
      if (key?.slice(1, -1).includes('_')) {
        return key;
      }
    }
  }
  return null;
}

/** `System.HttpRequest[Endpoint=https://host/path, Method=GET]`. Empty when the line has none. */
export function endpointIn(line: string): string {
  return /Endpoint=([^,\]]+)/.exec(line)?.[1] ?? '';
}

/** The host of a URL, or all of it when it is not written as one, as `callout:Named/path`. */
export function hostOf(url: string): string {
  return /^\w+:\/\/([^/?]+)/.exec(url)?.[1] ?? url;
}

/** In a cut line, only what follows the host shows that it is whole. */
export function isHostWhole(url: string): boolean {
  const scheme = url.indexOf('://');
  return scheme >= 0 && url.length > scheme + '://'.length + hostOf(url).length;
}
