import { jsonResponse } from '../_lib/hubAuth.js';

export function onRequest({ request }) {
  return jsonResponse(request, { ok: false, error: 'not_found' }, 404);
}
