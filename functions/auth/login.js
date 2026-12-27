import { handleOptionsDisallowed, startHubLogin } from '../_lib/hubAuth.js';

export function onRequestGet({ request, env }) {
  return startHubLogin(request, env);
}

export function onRequestOptions({ request }) {
  return handleOptionsDisallowed(request, 'GET');
}
