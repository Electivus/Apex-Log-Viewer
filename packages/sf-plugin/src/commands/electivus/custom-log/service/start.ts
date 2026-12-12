import { Flags } from '@salesforce/sf-plugins-core';

import { AlvCommand } from '../../../../command.js';
import { runCustomLogService, serviceFlags, type ServiceResult } from '../../../../customLogService.js';

export default class CustomLogServiceStart extends AlvCommand<ServiceResult> {
  public static override readonly summary =
    'Start a macOS service that captures new Custom Logs events now and at login.';
  public static override readonly description =
    'Requires a signed-in macOS desktop user, a Salesforce project and --yes. Capture is live only and spends the org-wide event delivery allocation. The service pins the resolved username. Each run stops when it spends its delivery budget. To restart an idle job or change the pinned username, stop the service first.';
  public static override readonly examples = [
    '<%= config.bin %> <%= command.id %> -o my-org --source app-events --yes --json'
  ];
  public static override readonly flags = {
    ...serviceFlags,
    yes: Flags.boolean({
      required: true,
      summary: 'Authorize capture now and at future logins. Deliveries count against the daily org quota.'
    })
  };

  public override async run(): Promise<ServiceResult> {
    const { flags } = await this.parse(CustomLogServiceStart);
    return this.printResult(await runCustomLogService('start', flags));
  }
}
