import { auth, handleOptionsDisallowed } from '../../_lib/site.js';

export function onRequestGet({ request, env }) {
  return auth.handleGetUserConfig(request, env);
}

export function onRequestPut({ request, env }) {
  return auth.handlePutUserConfig(request, env);
}

export function onRequestOptions({ request }) {
  return handleOptionsDisallowed(request, 'GET, PUT');
}

export function onRequest({ request, env }) {
  if (request.method === 'GET') {
    return auth.handleGetUserConfig(request, env);
  }
  if (request.method === 'PUT') {
    return auth.handlePutUserConfig(request, env);
  }
  return handleOptionsDisallowed(request, 'GET, PUT');
}
