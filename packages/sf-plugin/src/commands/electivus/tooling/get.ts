import { Flags } from '@salesforce/sf-plugins-core';
import { AlvCommand } from '../../../command.js';
import { core } from '../../../core.js';
import { targetOrgFlag } from '../../../flags.js';

export default class ToolingGet extends AlvCommand<unknown> {
  public static override readonly summary = 'Send a GET request to a Tooling API path or another path on the org.';
  public static override readonly flags = {
    path: Flags.string({
      required: true,
      summary:
        "Tooling API path such as sobjects/ApexLog/<id>, a path that starts with /, or a URL on the org's instance."
    }),
    'target-org': targetOrgFlag
  };

  public override async run(): Promise<unknown> {
    const { flags } = await this.parse(ToolingGet);
    return this.printResult(await core.tooling.get({ path: flags.path, targetOrg: flags['target-org'] }));
  }
}
