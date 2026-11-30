export function normalizePhone(value) {
  let digits = String(value ?? '').replace(/\D/g, '');
  if (digits.length === 10) digits = '7' + digits;
  if (digits.length === 11 && digits[0] === '8') digits = '7' + digits.slice(1);
  return /^7\d{10}$/.test(digits) ? '+' + digits : null;
}

export function normalizeEmail(value) {
  const email = String(value ?? '').trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

function cents(value) {
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(String(value));
  if (!match) throw new Error('Invalid monetary amount');
  const result = BigInt(match[2]) * 100n + BigInt((match[3] ?? '').padEnd(2, '0'));
  return match[1] ? -result : result;
}

function normalized(record, source) {
  const phones = source === 'crm' ? [record.phone] : record.contacts?.phones ?? [];
  const emails = source === 'crm' ? [record.email] : record.contacts?.emails ?? [];
  const timestamp = Date.parse(source === 'crm' ? record.updated_at : record.changed);
  if (!Number.isFinite(timestamp)) throw new Error('Invalid update timestamp');
  return {
    key: source + ':' + (source === 'crm' ? record.id : record.code),
    source,
    name: source === 'crm' ? record.name : record.full_name,
    timestamp,
    amount: cents(source === 'crm' ? record.amount : record.balance),
    phones: [...new Set(phones.map(normalizePhone).filter(Boolean))].sort(),
    emails: [...new Set(emails.map(normalizeEmail).filter(Boolean))].sort()
  };
}

function contactKeys(record) {
  return [...record.phones.map(x => 'phone:' + x), ...record.emails.map(x => 'email:' + x)];
}

function components(records, excluded) {
  const parent = records.map((_, i) => i);
  const size = records.map(() => 1);
  const find = i => {
    while (i !== parent[i]) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  const first = new Map();
  records.forEach((record, i) => {
    for (const contact of contactKeys(record)) {
      if (excluded.has(contact)) continue;
      if (!first.has(contact)) { first.set(contact, i); continue; }
      let a = find(i), b = find(first.get(contact));
      if (a === b) continue;
      if (size[a] < size[b]) [a, b] = [b, a];
      parent[b] = a;
      size[a] += size[b];
    }
  });
  return records.map((_, i) => find(i));
}

export function detectSharedContacts(records) {
  const owners = new Map();
  records.forEach((record, i) => {
    for (const contact of contactKeys(record)) {
      if (!owners.has(contact)) owners.set(contact, []);
      owners.get(contact).push(i);
    }
  });
  const shared = new Set();
  let changed;
  do {
    changed = false;
    const newlyShared = [];
    for (const [contact, indices] of owners) {
      if (indices.length < 3 || shared.has(contact)) continue;
      // Count independently connected clients, not raw contact occurrences.
      const groups = components(records, new Set([...shared, contact]));
      if (new Set(indices.map(i => groups[i])).size >= 3) newlyShared.push(contact);
    }
    for (const contact of newlyShared) { shared.add(contact); changed = true; }
  } while (changed);
  return shared;
}

export function mergeClients(crm, erp) {
  const records = [];
  let dropped = 0;
  for (const [source, items] of [['crm', crm], ['erp', erp]]) {
    for (const item of items) {
      if (source === 'crm' && String(item.status).trim().toLowerCase() === 'spam') {
        dropped++;
        continue;
      }
      const record = normalized(item, source);
      if (!record.phones.length && !record.emails.length) { dropped++; continue; }
      records.push(record);
    }
  }
  records.sort((a, b) => a.key.localeCompare(b.key, 'en'));
  const shared = detectSharedContacts(records);
  const groups = new Map();
  components(records, shared).forEach((root, i) => {
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(records[i]);
  });
  const clients = [...groups.values()].map(group => {
    const latest = [...group].sort((a, b) => b.timestamp - a.timestamp || a.key.localeCompare(b.key, 'en'))[0];
    const total = group.reduce((sum, record) => sum + record.amount, 0n);
    if (total > BigInt(Number.MAX_SAFE_INTEGER) || total < BigInt(Number.MIN_SAFE_INTEGER)) {
      throw new Error('Amount exceeds safe JSON numeric precision');
    }
    return {
      name: latest.name,
      phones: [...new Set(group.flatMap(x => x.phones))].filter(x => !shared.has('phone:' + x)).sort(),
      emails: [...new Set(group.flatMap(x => x.emails))].filter(x => !shared.has('email:' + x)).sort(),
      amount: Number(total) / 100,
      sources: [...new Set(group.map(x => x.source))].sort()
    };
  }).filter(client => client.amount >= 200);
  clients.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b), 'en'));
  return {
    result: {
      clients,
      stats: {
        crm_fetched: crm.length,
        erp_fetched: erp.length,
        records_dropped: dropped,
        duplicates_merged: records.length - groups.size,
        unique_clients: clients.length
      }
    },
    sharedContacts: [...shared].sort().map(x => x.slice(x.indexOf(':') + 1))
  };
}
