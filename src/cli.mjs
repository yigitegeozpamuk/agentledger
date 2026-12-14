import { readFile } from 'node:fs/promises';
import { analyze } from '../sdk/index.mjs';

try {
  const [file, ...extra] = process.argv.slice(2);
  if (!file || extra.length) throw new Error('Usage: node src/cli.mjs <input.json>');
  const input = JSON.parse(await readFile(file, 'utf8'));
  console.log(JSON.stringify(analyze(input), null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
