import {readFile, writeFile, rename, mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fetchAll} from '../src/fetch.mjs';
import {mergeClients} from '../src/merge.mjs';

const fixtureDirectory = process.argv[2];
const [crm, erp] = fixtureDirectory
  ? await Promise.all(['crm', 'erp'].map(async source => JSON.parse((await readFile(resolve(fixtureDirectory, source + '.json'), 'utf8')).replace(/^\uFEFF/, ''))))
  : await Promise.all(['crm', 'erp'].map(source => fetchAll(source, process.env.OOOBS_AUTH_TOKEN)));
const {result, sharedContacts} = mergeClients(crm, erp);
await mkdir('dist', {recursive: true});
await writeFile('dist/result.json.tmp', JSON.stringify(result, null, 2) + '\n');
await rename('dist/result.json.tmp', 'dist/result.json');
await writeFile('dist/shared-contacts.json', JSON.stringify(sharedContacts, null, 2) + '\n');
console.log(JSON.stringify({stats: result.stats, sharedContacts}));
