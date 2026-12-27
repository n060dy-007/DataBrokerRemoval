import {
  handleGetUserConfig,
  handleOptionsDisallowed,
  handlePutUserConfig,
} from '../../_lib/hubAuth.js';

export function onRequestGet({ request, env }) {
  return handleGetUserConfig(request, env);
}

export function onRequestPut({ request, env }) {
  return handlePutUserConfig(request, env);
}

export function onRequestOptions({ request }) {
  return handleOptionsDisallowed(request, 'GET, PUT');
}
