import { auth, handleOptionsDisallowed } from '../_lib/site.js';

export function onRequestGet({ request, env }) {
  return auth.handleHubCallback(request, env);
}

export function onRequestOptions({ request }) {
  return handleOptionsDisallowed(request, 'GET');
}
