import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const frontend = fileURLToPath(new URL('../../ifip-frontend/', import.meta.url));
const require = createRequire(new URL('../../ifip-frontend/package.json', import.meta.url));
const child = spawn(process.execPath, [require.resolve('next/dist/bin/next'), 'dev', '--port', '3000'], {
  cwd: frontend, stdio: 'inherit',
  env: { ...process.env, NEXT_PUBLIC_API_URL: 'http://localhost:5100/api/v1', NEXT_PUBLIC_APP_URL: 'http://localhost:3000' }
});
child.on('exit', code => process.exit(code ?? 1));
