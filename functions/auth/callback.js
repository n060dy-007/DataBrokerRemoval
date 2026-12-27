import { handleHubCallback, handleOptionsDisallowed } from '../_lib/hubAuth.js';

export function onRequestGet({ request, env }) {
  return handleHubCallback(request, env);
}

export function onRequestOptions({ request }) {
  return handleOptionsDisallowed(request, 'GET');
}
