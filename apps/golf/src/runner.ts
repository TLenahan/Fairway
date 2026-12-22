import { execFile } from 'node:child_process';

/** Runs a CLI and resolves with its stdout; rejects with its stderr on failure. */
export type Runner = (command: string, args: string[]) => Promise<{ stdout: string }>;

export const execRunner: Runner = (command, args) =>
  new Promise((resolve, reject) => {
    execFile(command, args, { maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        const detail = stderr.trim() || err.message;
        reject(new Error(`${command} ${args.slice(0, 2).join(' ')} failed: ${detail}`));
        return;
      }
      resolve({ stdout });
    });
  });
