// Dev: the Bun server (watching) and Vite together. Page: http://127.0.0.1:5847 (or the server's own 47137 after a build).
const server = Bun.spawn(['bun', '--watch', 'server/index.ts', '--dev'], { stdout: 'inherit', stderr: 'inherit', cwd: import.meta.dir + '/..' });
const vite = Bun.spawn(['bun', '--bun', 'vite'], { stdout: 'inherit', stderr: 'inherit', cwd: import.meta.dir + '/..' });
const stop = () => { server.kill(); vite.kill(); process.exit(0); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);
await Promise.race([server.exited, vite.exited]);
stop();
