import { stat } from 'node:fs/promises';
import path from 'node:path';

import {
  CUSTOM_LOG_LEVELS,
  CUSTOM_LOG_LIMITS,
  type CustomLogCaptureResult,
  type PrintsAsJson
} from '@alv/core/contracts';
import { Flags } from '@salesforce/sf-plugins-core';
import { AlvCommand } from '../../../command.js';
import { core } from '../../../core.js';
import { finishLines, updatePrinter, withInterrupt, withNextSteps } from '../../../customLogCapture.js';
import { CUSTOM_LOG_REFERENCE_NOTE } from '../../../customLogReference.js';
import { targetOrgFlag } from '../../../flags.js';

export default class CustomLogCapture extends AlvCommand<PrintsAsJson<CustomLogCaptureResult>> {
  public static override readonly summary =
    'Capture new events of a platform event log source into the local event store, so "custom-log list" can read them offline.';
  public static override readonly description =
    'Capture is live only. It subscribes to the events published from the moment it subscribes and stores each one whole under apexlogs/. ' +
    'It never fetches an event published before that, not even after a dropped connection or between two runs, because every event delivered counts against the org-wide daily allocation, which the org shares with its integrations. ' +
    'Events published while nothing captured are never fetched, and the result lists each such interval as a gap.\n\n' +
    'By default it listens for --max-time seconds, or until this run has spent its delivery budget. ' +
    'The budget is about half of the remaining daily allocation, or 5,000 deliveries when Salesforce does not report the allowance, which can be more than half of what remains. ' +
    'It is checked as responses arrive and Salesforce sends a whole response at a time, so a run can pass it by one response.\n\n' +
    'The result says why the run stopped (outcome), how many events it delivered and stored, and where the store is. ' +
    "allowance holds the org's daily event delivery allocation that Salesforce reported when the run first took the lease (remaining and max, absent when Salesforce did not report them) and this run's budget; delivered can pass budget when the run loses the lease and wins it back; " +
    'remaining minus delivered estimates what is left. ' +
    'A run without --follow that finds another VS Code window or sf command capturing the source stops at once with outcome capturedElsewhere, ' +
    'and holder names that process: its surface, pid, host, and since, when it started capturing.\n\n' +
    'With --follow it keeps capturing, prints each stored row to stdout and state changes to stderr, and stops on Ctrl-C with exit code 0. A second Ctrl-C quits at once.\n\n' +
    CUSTOM_LOG_REFERENCE_NOTE;
  public static override readonly examples = [
    '<%= config.bin %> <%= command.id %> --source app-events --target-org dev --json',
    '<%= config.bin %> <%= command.id %> --source app-events --target-org dev --max-time 20 --json',
    '<%= config.bin %> <%= command.id %> --source app-events --target-org dev --follow --min-level WARN'
  ];
  public static override readonly flags = {
    follow: Flags.boolean({
      summary: 'Keep capturing and print each stored row until you press Ctrl-C.'
    }),
    'max-time': Flags.integer({
      min: 1,
      max: CUSTOM_LOG_LIMITS.drainMs.max / 1000,
      exclusive: ['follow'],
      summary: `Listen for this many seconds, then stop (default ${CUSTOM_LOG_LIMITS.drainMs.default / 1000}).`
    }),
    'min-level': Flags.option({
      options: CUSTOM_LOG_LEVELS,
      dependsOn: ['follow'],
      summary: 'Print only rows at or above this level. Everything is stored either way.'
    })(),
    source: Flags.string({
      required: true,
      summary:
        'Event source id from "sf electivus custom-log sources". Never chosen for you, because capturing spends the org delivery allocation.'
    }),
    'service-mode': Flags.boolean({ hidden: true, dependsOn: ['follow', 'target-org'] }),
    'target-org': targetOrgFlag,
    user: Flags.string({
      dependsOn: ['follow'],
      summary: 'Print only rows logged by this username. Everything is stored either way.'
    })
  };

  public override async run(): Promise<PrintsAsJson<CustomLogCaptureResult>> {
    const { flags } = await this.parse(CustomLogCapture);
    // No flag default: oclif counts a default as the flag being present, which would void dependsOn and exclusive.
    const follow = flags.follow === true;
    const serviceMode = flags['service-mode'] === true;
    const printsProgress = follow && !this.jsonEnabled();
    const targetOrg = flags['target-org'];
    const projectDir = process.cwd();

    try {
      const result = await withInterrupt(
        async signal => {
          if (serviceMode) {
            const manifest = await stat(path.join(projectDir, 'sfdx-project.json'));
            if (!manifest.isFile()) throw new Error('The service working directory no longer has sfdx-project.json.');
            const { username } = await core.org.resolve({ targetOrg }, { signal });
            if (username !== targetOrg) {
              throw new Error(
                'The pinned username no longer resolves to its login. Stop the service and start it again.'
              );
            }
          }
          return core.customLog.capture(
            {
              targetOrg,
              projectDir,
              source: flags.source,
              follow,
              maxDurationMs: flags['max-time'] === undefined ? undefined : flags['max-time'] * 1000,
              filter: { minLevel: flags['min-level'], user: flags.user }
            },
            {
              signal,
              onUpdate: printsProgress
                ? updatePrinter({
                    out: serviceMode ? undefined : line => this.log(line),
                    err: line => this.logToStderr(line)
                  })
                : undefined
            }
          );
        },
        {
          onInterrupt: printsProgress ? () => this.logToStderr('Stopping. Press Ctrl-C again to quit now.') : undefined,
          handleTerminate: serviceMode
        }
      );
      if (!printsProgress) return this.printResult(result);
      for (const line of finishLines(result)) this.logToStderr(line);
      return result;
    } catch (error) {
      throw withNextSteps(error);
    }
  }
}
