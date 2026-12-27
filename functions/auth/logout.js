import { handleHubLogout, handleOptionsDisallowed } from '../_lib/hubAuth.js';

export function onRequestPost({ request, env }) {
  return handleHubLogout(request, env);
}

export function onRequestOptions({ request }) {
  return handleOptionsDisallowed(request, 'POST');
}
