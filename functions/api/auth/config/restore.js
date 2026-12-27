import { handleOptionsDisallowed, handleRestoreUserConfig } from '../../../_lib/hubAuth.js';

export function onRequestPost({ request, env }) {
  return handleRestoreUserConfig(request, env);
}

export function onRequestOptions({ request }) {
  return handleOptionsDisallowed(request, 'POST');
}
