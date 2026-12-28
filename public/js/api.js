export async function api(method, path, body) {
  if (globalThis.ufDemo) return globalThis.ufDemo(method, path, body);
  let r;
  try {
    r = await fetch('/api' + path, { method, headers: method === 'GET' ? {} : { 'content-type': 'application/json' }, body: method === 'GET' ? undefined : JSON.stringify(body || {}) });
  } catch { throw Object.assign(new Error('offline'), { code: 'offline' }); }
  const data = await r.json().catch(() => ({ error: 'server_error' }));
  if (!r.ok) throw Object.assign(new Error(data.error), { code: data.error, status: r.status });
  return data;
}
