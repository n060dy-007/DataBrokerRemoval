import { syncD4t4VaultToProfileHub } from '../../_lib/profileHubClient.js';
import { auth, handleOptionsDisallowed } from '../../_lib/site.js';

function isLocalDevRequest(request) {
  try {
    const u = new URL(request.url);
    return u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
  } catch (err) {
    return !err;
  }
}

export async function handlePutConfigWithMirror(request, env, waitUntil, opts = {}) {
  const res = await auth.handlePutUserConfig(request, env, opts);
  if (res.status === 200 && env?.PROFILE_HUB) {
    const mirrorTask = (async () => {
      const [body, session] = await Promise.all([
        res.clone().json().catch(() => null),
        auth.getHubAuth(request, env, { ...opts, isDev: Boolean(opts.isDev ?? isLocalDevRequest(request)) }),
      ]);
      if (body?.ok && body.settings && session?.decision?.authenticated && session.decision.user?.id) {
        await syncD4t4VaultToProfileHub(env, session.decision.user.id, body.settings, {
          siteRole: session.decision.siteRole,
          fallbackDisplayName: session.decision.profile?.displayName || session.decision.user?.email || '',
          fallbackUsername: session.decision.profile?.username || null,
          changeSummary: body.changeSummary || 'Saved from d4t4.win',
        });
      }
    })();
    if (typeof waitUntil === 'function') waitUntil(mirrorTask);
    else await mirrorTask;
  }
  return res;
}

export function onRequestGet({ request, env }) {
  return auth.handleGetUserConfig(request, env);
}

export function onRequestPut({ request, env, waitUntil }) {
  return handlePutConfigWithMirror(request, env, waitUntil);
}

export function onRequestOptions({ request }) {
  return handleOptionsDisallowed(request, 'GET, PUT');
}

export function onRequest({ request, env, waitUntil }) {
  if (request.method === 'GET') {
    return auth.handleGetUserConfig(request, env);
  }
  if (request.method === 'PUT') {
    return handlePutConfigWithMirror(request, env, waitUntil);
  }
  return handleOptionsDisallowed(request, 'GET, PUT');
}
