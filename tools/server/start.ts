/** `npm start`: sestaví produkční verzi a spustí ji jen pro tento počítač na pevné adrese. */
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { isPortBusy, PortBusyError, serve } from './staticServer';

/** Pevný port: s jinou adresou by prohlížeč otevřel jinou (prázdnou) databázi. */
const PORT = 5173;

function busy(): never {
  console.error(
    `\nPort ${PORT} už něco používá, proto se aplikace nespustila.\n` +
      'Nejspíš běží jiné okno s „npm start“ nebo „npm run dev“. Ukončete ho (Ctrl+C) a zkuste to znovu.\n' +
      `Jiný port se záměrně nepoužije: vaše pokusy jsou uložené pro adresu http://localhost:${PORT}.`,
  );
  process.exit(1);
}

if (await isPortBusy(PORT)) busy();

const build = spawnSync('npm run build', { stdio: 'inherit', shell: true });
if (build.status !== 0) {
  console.error('\nSestavení selhalo, aplikace se nespustila.');
  process.exit(build.status ?? 1);
}

try {
  await serve(PORT, { root: resolve('dist') });
} catch (error) {
  if (error instanceof PortBusyError) busy();
  throw error;
}
console.log(
  `\nAplikace běží na http://localhost:${PORT} (jen na tomto počítači). Ukončíte ji Ctrl+C.`,
);
