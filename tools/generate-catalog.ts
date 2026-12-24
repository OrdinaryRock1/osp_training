import { resolve } from 'node:path';
import { generateCatalog } from './content/generateCatalog';

const catalog = await generateCatalog(resolve('public'));
console.log(`Katalog public/tests/catalog.json: ${catalog.tests.length} test(ů).`);
