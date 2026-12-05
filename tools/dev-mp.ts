// npm run dev:mp — Vite (game, :5173) + wrangler dev (multiplayer server, :8787) together; Ctrl+C stops both.
import { spawn } from 'node:child_process';

const env = { ...process.env, XDG_CONFIG_HOME: 'D:\dev-cache\config', WRANGLER_SEND_METRICS: 'false' };
const kids = [
  spawn('npm', ['run', 'server'], { stdio: 'inherit', shell: true, env }),
  spawn('npm', ['run', 'dev'], { stdio: 'inherit', shell: true, env }),
];
const stop = () => {
  for (const k of kids) k.kill();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
for (const k of kids) k.on('exit', stop);
