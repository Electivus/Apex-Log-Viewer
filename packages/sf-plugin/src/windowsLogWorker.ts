import { fileURLToPath } from 'node:url';

import { core } from './core.js';
import { finishLines, requirePinnedLogin, updatePrinter } from './customLogCapture.js';
import {
  launchWindowsWorker,
  readWindowsJob,
  runWindowsWorker,
  windowsJobFile,
  workerLog
} from './windowsLogProcess.js';

const entry = fileURLToPath(import.meta.url);

async function main(mode: string, file: string, id: string) {
  if (!/^[a-f0-9]{32}$/.test(id)) throw new Error('Invalid Custom Logs worker identity.');
  if (mode === 'login') {
    const job = await readWindowsJob(file);
    if (job?.id === id) await launchWindowsWorker(process.execPath, entry, file, job);
    return;
  }
  if (mode !== 'run') throw new Error('Invalid Custom Logs worker mode.');

  await runWindowsWorker(
    file,
    id,
    async (job, signal) => {
      process.chdir(job.projectRoot);
      await requirePinnedLogin(job.projectRoot, job.username, signal);
      const log = (line: string) => process.stderr.write(line + '\n');
      const result = await core.customLog.capture(
        { targetOrg: job.username, projectDir: job.projectRoot, source: job.source, follow: true },
        { signal, onUpdate: updatePrinter({ err: log }) }
      );
      for (const line of finishLines(result)) log(line);
    },
    result => {
      if (process.connected) process.send?.(result);
    }
  );
}

const [, , mode, target, id] = process.argv;
if (mode && target && id) {
  const file =
    mode === 'login' && /^[a-f0-9]{32}$/.test(target) ? windowsJobFile(process.env.LOCALAPPDATA, target) : target;
  try {
    await main(mode, file, id);
  } catch (error) {
    const message = (error instanceof Error ? error.message : String(error)) + '\n';
    if (mode === 'login') {
      const { appendFile } = await import('node:fs/promises');
      await appendFile(workerLog(file), message, { mode: 0o600 });
    } else {
      process.stderr.write(message);
    }
    process.exitCode = 1;
  }
}
