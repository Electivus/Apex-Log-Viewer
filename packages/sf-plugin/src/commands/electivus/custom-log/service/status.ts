import { AlvCommand } from '../../../../command.js';
import { runCustomLogService, serviceFlags, type ServiceResult } from '../../../../customLogService.js';

export default class CustomLogServiceStatus extends AlvCommand<ServiceResult> {
  public static override readonly summary = 'Show whether a Custom Logs login service is installed or running.';
  public static override readonly description =
    'Run from the same Salesforce project with the original --target-org and --source values. A running process is not proof of a live subscription. See logPath for capture diagnostics. An idle job has no process. An unloaded job has a login file but no complete registration. Stop the job before starting it again.';
  public static override readonly examples = [
    '<%= config.bin %> <%= command.id %> -o my-org --source app-events --json'
  ];
  public static override readonly flags = serviceFlags;

  public override async run(): Promise<ServiceResult> {
    const { flags } = await this.parse(CustomLogServiceStatus);
    return this.printResult(await runCustomLogService('status', flags));
  }
}
