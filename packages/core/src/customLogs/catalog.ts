/** Questions a call asks of a `SourceCatalog`: which source it reads, and how `sources` reports each one. Pure. */

import type {
  CustomLogColumn,
  CustomLogListResult,
  CustomLogPayloadInfo,
  CustomLogSourceInfo,
  CustomLogSourceObjects
} from './contracts.js';
import { customLogError } from './errors.js';
import {
  assertNever,
  headerObject,
  listedObject,
  listingOf,
  type CatalogEntry,
  type ResolvedField,
  type ResolvedListing,
  type ResolvedPayload,
  type ResolvedShape,
  type ResolvedSource,
  type SourceCatalog
} from './resolved.js';

/** The sources a call may pick without `--source`: every ready source. */
export function implicitCandidates(catalog: SourceCatalog): ResolvedSource[] {
  return catalog.entries.flatMap(entry => (entry.state === 'ready' ? [entry.source] : []));
}

/** A full sentence: every `unavailable` message already ends with its period. */
function describeUnavailable(entry: Exclude<CatalogEntry, { state: 'ready' }>): string {
  if (entry.state === 'unavailable') return `${entry.reason}: ${entry.message}`;
  return entry.hint === 'collision' ? 'not installed (a Log__c exists that is not Nebula Logger).' : 'not installed.';
}

/** The error for an id no source answers to, with the ids that exist. */
function unknownSource(sourceId: string, known: readonly string[]): never {
  throw customLogError(
    'CUSTOM_LOG_SOURCE_NOT_FOUND',
    `Unknown log source "${sourceId}". Known sources: ${known.join(', ') || 'none'}.`
  );
}

function findEntry(catalog: SourceCatalog, sourceId: string): CatalogEntry {
  const entry = catalog.entries.find(item => item.head.id === sourceId);
  return (
    entry ??
    unknownSource(
      sourceId,
      catalog.entries.map(item => item.head.id)
    )
  );
}

/**
 * Explicit id → that source (SOURCE_NOT_FOUND / SOURCE_UNAVAILABLE). None → the only implicit
 * candidate; several → SOURCE_REQUIRED with their ids; none → NO_SOURCE. Never "first wins", so a
 * script that omits `--source` cannot start reading another source when the project adds one.
 */
export function requireSource(catalog: SourceCatalog, sourceId: string | undefined): ResolvedSource {
  if (sourceId !== undefined) {
    const entry = findEntry(catalog, sourceId);
    if (entry.state === 'ready') return entry.source;
    throw customLogError(
      'CUSTOM_LOG_SOURCE_UNAVAILABLE',
      `Log source "${sourceId}" is not available: ${describeUnavailable(entry)}`
    );
  }
  const candidates = implicitCandidates(catalog);
  if (candidates.length === 1) return candidates[0]!;
  if (candidates.length === 0) {
    throw customLogError(
      'CUSTOM_LOG_NO_SOURCE',
      'No log source is ready in this org. Run "sf electivus custom-log sources" to see why.'
    );
  }
  throw customLogError(
    'CUSTOM_LOG_SOURCE_REQUIRED',
    `Several log sources are ready (${candidates.map(source => source.id).join(', ')}). Pass one with --source.`
  );
}

function prefixOf(recordId: string): string {
  return recordId.slice(0, 3);
}

function levelOwning(source: ResolvedSource, prefix: string): 'transaction' | 'entry' | undefined {
  const { shape } = source;
  switch (shape.kind) {
    case 'transactions':
      if (shape.transaction.keyPrefix === prefix) return 'transaction';
      return shape.entry.keyPrefix === prefix ? 'entry' : undefined;
    case 'entries':
      return shape.entry.keyPrefix === prefix ? 'entry' : undefined;
    default:
      return assertNever(shape, 'record shape');
  }
}

/**
 * Route a record id to the source that owns it: explicit id must own the prefix; otherwise
 * first implicit candidate in catalog order whose transaction or entry key prefix matches.
 */
export function requireSourceForRecord(
  catalog: SourceCatalog,
  sourceId: string | undefined,
  recordId: string
): { source: ResolvedSource; level: 'transaction' | 'entry' } {
  const prefix = prefixOf(recordId);
  const candidates = sourceId === undefined ? implicitCandidates(catalog) : [requireSource(catalog, sourceId)];
  for (const source of candidates) {
    const level = levelOwning(source, prefix);
    if (level) return { source, level };
  }
  throw customLogError(
    'CUSTOM_LOG_SOURCE_NOT_FOUND',
    sourceId === undefined
      ? `No ready log source owns record id ${recordId}.`
      : `Record id ${recordId} does not belong to log source "${sourceId}".`
  );
}

/** `defaultSourceId` of the `sources` result: the source `requireSource(catalog, undefined)` would pick. */
export function defaultSourceId(catalog: SourceCatalog): string | undefined {
  const candidates = implicitCandidates(catalog);
  return candidates.length === 1 ? candidates[0]!.id : undefined;
}

function payloadInfo(payload: ResolvedPayload | undefined): CustomLogPayloadInfo | undefined {
  return payload?.state === 'readable' ? { field: payload.field.api, columns: [...payload.columns] } : undefined;
}

/** What a list of `listing` can filter on. `sources` reports it, so a flag and the query cannot disagree. */
export function capabilitiesOf(
  listing: ResolvedListing
): Pick<CustomLogSourceInfo['capabilities'], 'levelFilter' | 'userFilter'> {
  return { levelFilter: listing.filters.level.kind !== 'none', userFilter: listing.filters.user !== undefined };
}

type ReadyFacts = Pick<CustomLogSourceInfo, 'capabilities' | 'entryCapabilities' | 'payload'> & {
  objects: CustomLogSourceObjects;
};

function readyFacts(shape: ResolvedShape): ReadyFacts {
  const header = headerObject(shape);
  const transactionPayload = payloadInfo(header?.payload);
  const entryPayload = payloadInfo(shape.entry.payload);
  return {
    objects: {
      ...(header ? { transaction: header.object } : {}),
      entry: shape.entry.object
    },
    capabilities: {
      ...capabilitiesOf(listingOf(shape, false)),
      apexLogLink: listedObject(shape).roles.requestId !== undefined
    },
    entryCapabilities: capabilitiesOf(listingOf(shape, true)),
    payload: {
      ...(transactionPayload ? { transaction: transactionPayload } : {}),
      ...(entryPayload ? { entry: entryPayload } : {})
    }
  };
}

/** A source as `sources` reports it. One that is not ready has the ready-only fields empty, as the contract says. */
export function toSourceInfo(entry: CatalogEntry): CustomLogSourceInfo {
  const { head } = entry;
  const named = {
    id: head.id,
    label: head.label,
    origin: head.origin,
    shape: head.shape,
    ...(head.namespace ? { namespace: head.namespace } : {})
  };
  if (entry.state !== 'ready') {
    const { head: _head, ...state } = entry;
    return {
      ...named,
      objects: { ...head.objects },
      hiddenFields: [],
      unmappedLevels: [],
      capabilities: { levelFilter: false, userFilter: false, apexLogLink: false },
      entryCapabilities: { levelFilter: false, userFilter: false },
      payload: {},
      ...state
    };
  }
  const { shape, hidden, levels } = entry.source;
  return {
    ...named,
    ...readyFacts(shape),
    hiddenFields: [...hidden],
    unmappedLevels: [...levels.unmapped],
    state: 'ready'
  };
}

export function toColumns(fields: readonly ResolvedField[]): CustomLogColumn[] {
  return fields.map(field => ({ key: field.key, label: field.label }));
}

/** The display columns of a list: the listed object's, and the header's when rows carry `log`. */
export function listColumns(listing: ResolvedListing): Pick<CustomLogListResult, 'columns' | 'logColumns'> {
  switch (listing.rows) {
    case 'headers':
      return { columns: toColumns(listing.header.columns) };
    case 'entries':
      return { columns: toColumns(listing.entry.columns) };
    case 'entriesWithLog':
      return { columns: toColumns(listing.entry.columns), logColumns: toColumns(listing.header.columns) };
    default:
      return assertNever(listing, 'listing');
  }
}
