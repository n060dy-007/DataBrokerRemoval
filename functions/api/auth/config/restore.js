import { auth, handleOptionsDisallowed } from '../../../_lib/site.js';

export function onRequestPost({ request, env }) {
  return auth.handleRestoreUserConfig(request, env);
}

export function onRequestOptions({ request }) {
  return handleOptionsDisallowed(request, 'POST');
}

export function onRequest({ request, env }) {
  if (request.method === 'POST') {
    return auth.handleRestoreUserConfig(request, env);
  }
  return handleOptionsDisallowed(request, 'POST');
}
