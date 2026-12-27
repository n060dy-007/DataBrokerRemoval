import { handleGetAuthMe, handleOptionsDisallowed } from '../../_lib/hubAuth.js';

export function onRequestGet({ request, env }) {
  return handleGetAuthMe(request, env);
}

export function onRequestOptions({ request }) {
  return handleOptionsDisallowed(request, 'GET');
}
