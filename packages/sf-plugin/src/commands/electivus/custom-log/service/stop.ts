import { AlvCommand } from '../../../../command.js';
import { runCustomLogService, serviceFlags, type ServiceResult } from '../../../../customLogService.js';

export default class CustomLogServiceStop extends AlvCommand<ServiceResult> {
  public static override readonly summary =
    'Stop a macOS Custom Logs service and remove its launch-at-login definition.';
  public static override readonly description =
    'Run from the same Salesforce project with the original --target-org and --source values. This command does not connect to Salesforce or delete captured events.';
  public static override readonly examples = [
    '<%= config.bin %> <%= command.id %> -o my-org --source app-events --json'
  ];
  public static override readonly flags = serviceFlags;

  public override async run(): Promise<ServiceResult> {
    const { flags } = await this.parse(CustomLogServiceStop);
    return this.printResult(await runCustomLogService('stop', flags));
  }
}
