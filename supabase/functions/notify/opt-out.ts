// List-Unsubscribe (RFC 8058) and the form at albums.ink/reminders.html.
// Never change preferences on a GET, a link preview or an ordinary notify kick.
export async function optOut(req: Request, disable: (token: string) => Promise<void>): Promise<Response> {
  const reply = (status: number) => Response.json({ ok: status === 200 }, {
    status, headers: {
      'Access-Control-Allow-Origin': 'https://albums.ink',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
    },
  });
  if (req.method !== 'POST') return reply(405);
  const type = req.headers.get('content-type')?.split(';')[0].toLowerCase().trim();
  if (type !== 'application/x-www-form-urlencoded' && type !== 'multipart/form-data') return reply(415);
  if (Number(req.headers.get('content-length')) > 4096) return reply(413);
  let token: string | null;
  try {
    const form = await req.formData();
    const link = new URL(req.url).searchParams.get('token');
    if (link !== null && form.get('List-Unsubscribe') !== 'One-Click') return reply(400);
    token = link ?? String(form.get('token') || '');
    if (!/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(token)) return reply(400);
  } catch { return reply(400); }
  try {
    await disable(token);
    return reply(200);
  } catch {
    // Never log a token, a request URL, a recipient or a raw database error.
    return reply(503);
  }
}
