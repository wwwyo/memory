// Starting the night at a fixed time (`seahorse schedule`). On macOS a launchd agent runs `seahorse night`
// every day at the time in config.json; launchd runs a time missed while the Mac slept once it wakes. Elsewhere
// seahorse prints a cron line for the owner to add. Changing the time is editing config.json and scheduling again.

import { createHash } from 'node:crypto';

export interface Job {
  /** Absolute paths: the Node binary, seahorse's main.ts and the memory folder. */
  node: string;
  main: string;
  dir: string;
  /** Local time, HH:MM. */
  at: string;
  /** PATH for the job, so it finds the model's command (launchd starts with almost none). */
  path: string;
  /** Where the job's own messages go. */
  logFile: string;
}

/** One agent per memory folder, so two folders can each have their night. */
export function launchdLabel(dir: string): string {
  return `seahorse.night.${createHash('sha256').update(dir).digest('hex').slice(0, 8)}`;
}

export function launchdPlist(job: Job): string {
  const [hour, minute] = job.at.split(':').map(Number);
  const strings = (values: string[]) => values.map((v) => `    <string>${xml(v)}</string>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${launchdLabel(job.dir)}</string>
  <key>ProgramArguments</key>
  <array>
${strings([job.node, job.main, 'night', '--dir', job.dir])}
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>${xml(job.path)}</string>
  </dict>
  <key>StartCalendarInterval</key>
  <dict>
    <key>Hour</key>
    <integer>${hour}</integer>
    <key>Minute</key>
    <integer>${minute}</integer>
  </dict>
  <key>StandardOutPath</key>
  <string>${xml(job.logFile)}</string>
  <key>StandardErrorPath</key>
  <string>${xml(job.logFile)}</string>
</dict>
</plist>
`;
}

export function cronLine(job: Job): string {
  const [hour, minute] = job.at.split(':').map(Number);
  // cron reads % as a line break, and escaping it differs between crons, so such paths are refused.
  const odd = [job.node, job.main, job.dir, job.path, job.logFile].find((part) => /[%\\\n]/.test(part));
  if (odd !== undefined) throw new Error(`cannot write a cron line for a path with %, \\ or a line break: ${odd}`);
  const command = [job.node, job.main, 'night', '--dir', job.dir].map(shell).join(' ');
  return `${minute} ${hour} * * * PATH=${shell(job.path)} ${command} >> ${shell(job.logFile)} 2>&1`;
}

function xml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function shell(text: string): string {
  return /^[\w@+=:,./-]+$/.test(text) ? text : `'${text.replace(/'/g, `'\\''`)}'`;
}
