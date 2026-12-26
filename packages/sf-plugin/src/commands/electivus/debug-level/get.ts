import type { RuntimeDebugLevelRecord } from '@alv/core/contracts';
import { AlvCommand } from '../../../command.js';
import { core } from '../../../core.js';
import { developerNameFlag, idFlag, targetOrgFlag } from '../../../flags.js';

export default class DebugLevelGet extends AlvCommand<RuntimeDebugLevelRecord> {
  public static override readonly summary = 'Get a debug level by id or developer name.';
  public static override readonly flags = {
    'developer-name': developerNameFlag,
    id: idFlag,
    'target-org': targetOrgFlag
  };

  public override async run(): Promise<RuntimeDebugLevelRecord> {
    const { flags } = await this.parse(DebugLevelGet);
    if (Boolean(flags.id) === Boolean(flags['developer-name'])) {
      throw new Error('Supply exactly one of --id or --developer-name.');
    }
    const level = await core.debugLevel.get({
      developerName: flags['developer-name'],
      id: flags.id,
      targetOrg: flags['target-org']
    });
    if (!level) {
      throw new Error(`Debug level ${flags.id ?? `'${flags['developer-name']}'`} was not found.`);
    }
    return this.printResult(level);
  }
}
