export async function fetchAll(source, token, fetchImpl = fetch) {
  if (!['crm', 'erp'].includes(source)) throw new Error('Unknown source');
  if (!token) throw new Error('Set OOOBS_AUTH_TOKEN');
  const items = [], ids = new Set();
  let totalPages, total;
  for (let page = 1; page <= (totalPages ?? 1); page++) {
    const response = await fetchImpl(`https://test.ooobs.ru/api/v3/${source}?page=${page}`, {
      headers: {'X-Auth-Token': token, Accept: 'application/json'},
      signal: AbortSignal.timeout(20000)
    });
    if (!response.ok) throw new Error(`${source} page ${page}: HTTP ${response.status}`);
    const data = await response.json();
    if (data.page !== page || !Number.isInteger(data.total_pages) || data.total_pages < 1 ||
        !Number.isInteger(data.total) || data.total < 0 || !Array.isArray(data.items)) {
      throw new Error(`${source}: invalid pagination response`);
    }
    totalPages ??= data.total_pages;
    total ??= data.total;
    if (totalPages !== data.total_pages || total !== data.total) throw new Error('Source changed during pagination');
    for (const record of data.items) {
      const id = source === 'crm' ? record.id : record.code;
      if (id == null || ids.has(id)) throw new Error(`${source}: missing or repeated record ID`);
      ids.add(id);
      items.push(record);
    }
  }
  if (items.length !== total) throw new Error(`${source}: incomplete dataset`);
  return items;
}
