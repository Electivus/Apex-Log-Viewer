import { Flags } from '@salesforce/sf-plugins-core';

import { AlvCommand } from '../../../../command.js';
import { runCustomLogService, serviceFlags, type ServiceResult } from '../../../../customLogService.js';

export default class CustomLogServiceStart extends AlvCommand<ServiceResult> {
  public static override readonly summary = 'Start per-user Custom Logs capture now and at login on macOS or Windows.';
  public static override readonly description =
    "Requires a Salesforce project and --yes. macOS uses LaunchAgents for the signed-in desktop user. Windows registers new services in the current user's Run registry key and keeps existing Startup shortcuts. Capture is live only and spends the org-wide event delivery allocation. The service pins the resolved username. Each run stops when it spends its delivery budget. To restart an idle job or change the pinned username, stop the service first. If your policy blocks login capture, use capture --follow in the foreground.";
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
