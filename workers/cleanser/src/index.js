import { DurableObject } from 'cloudflare:workers';
import { runDailySlaSweep, runWeeklyHealthReport } from './cron.js';
import { INTERNAL_AUTH_HEADER, verifyTimestampedSignature } from './crypto.js';
import {
  finalizeRemovalBatch,
  prepareRemovalBatch,
  reviewVerificationReceipt,
} from './dispatch.js';
import { handleInboundEmailMessage, processInboundBrokerEmail } from './inbound.js';
import { createCleanserRepository } from './repository.js';

function jsonReply(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

const DAY_MS = 24 * 60 * 60 * 1000;

export class CleanserStore extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.repo = createCleanserRepository(ctx.storage.sql);
    ctx.blockConcurrencyWhile(async () => {
      this.repo.initSchema();
      const existingAlarm = await ctx.storage.getAlarm();
      if (existingAlarm === null) {
        await ctx.storage.setAlarm(Date.now() + DAY_MS);
      }
    });
  }

  async alarm() {
    await runDailySlaSweep(this.repo, this.env);
    if (new Date().getUTCDay() === 1) {
      await runWeeklyHealthReport(this.repo, this.env);
    }
    await this.ctx.storage.setAlarm(Date.now() + DAY_MS);
  }

  async fetch(request) {
    const url = new URL(request.url);
    const { pathname } = url;

    if (request.method === 'POST' && pathname === '/internal/dispatch/prepare') {
      const body = await request.json().catch(() => null);
      const res = await prepareRemovalBatch(this.repo, this.env, body);
      return jsonReply(res, res.ok ? 201 : (res.status || 400));
    }

    if (request.method === 'POST' && pathname === '/internal/dispatch/finalize') {
      const body = await request.json().catch(() => null);
      const res = await finalizeRemovalBatch(this.repo, this.env, body);
      return jsonReply(res, res.ok ? 200 : (res.status || 400));
    }

    if (request.method === 'POST' && pathname === '/internal/inbound') {
      const body = await request.json().catch(() => null);
      const res = await processInboundBrokerEmail(this.repo, this.env, body || {});
      return jsonReply(res, res.ok ? 200 : 400);
    }

    if (request.method === 'POST' && pathname === '/internal/cron/daily') {
      const res = await runDailySlaSweep(this.repo, this.env);
      return jsonReply(res, 200);
    }

    if (request.method === 'POST' && pathname === '/internal/cron/weekly') {
      const res = await runWeeklyHealthReport(this.repo, this.env);
      return jsonReply(res, 200);
    }

    if (request.method === 'GET' && pathname === '/internal/runs') {
      const hubUserId = (url.searchParams.get('hubUserId') || '').trim();
      if (!hubUserId) return jsonReply({ ok: false, error: 'missing_hub_user_id' }, 400);
      const limit = Number.parseInt(url.searchParams.get('limit') || '100', 10);
      return jsonReply({ ok: true, ...this.repo.listUserRunsAndRequests(hubUserId, limit) }, 200);
    }

    if (request.method === 'GET' && pathname === '/internal/receipts') {
      const hubUserId = (url.searchParams.get('hubUserId') || '').trim();
      if (!hubUserId) return jsonReply({ ok: false, error: 'missing_hub_user_id' }, 400);
      const requestId = (url.searchParams.get('requestId') || '').trim() || null;
      const limit = Number.parseInt(url.searchParams.get('limit') || '100', 10);
      return jsonReply({ ok: true, receipts: this.repo.listReceiptsForUser(hubUserId, requestId, limit) }, 200);
    }

    if (request.method === 'POST' && pathname === '/internal/receipts/review') {
      const body = await request.json().catch(() => null);
      const res = await reviewVerificationReceipt(this.repo, this.env, body);
      return jsonReply(res, res.ok ? 200 : (res.status || 400));
    }

    if (request.method === 'GET' && pathname === '/internal/health') {
      return jsonReply({ ok: true, catalogHealth: this.repo.getCatalogHealthSummary() }, 200);
    }

    return jsonReply({ ok: false, error: 'not_found' }, 404);
  }
}

export async function handleWorkerFetch(request, env) {
  const url = new URL(request.url);
  if (!url.pathname.startsWith('/internal/') || url.pathname === '/internal/inbound' || url.pathname.startsWith('/internal/cron/')) {
    return jsonReply({ ok: false, error: 'not_found' }, 404);
  }

  let bodyText = '';
  if (request.method === 'POST' || request.method === 'PUT') {
    bodyText = await request.text();
    if (new TextEncoder().encode(bodyText).byteLength > 64 * 1024) {
      return jsonReply({ ok: false, error: 'payload_too_large' }, 413);
    }
  }

  const signMessage = request.method === 'GET'
    ? `GET:${url.pathname}${url.search}`
    : bodyText;

  const authCheck = await verifyTimestampedSignature({
    secret: env?.CLEANSER_INTERNAL_SECRET,
    headerValue: request.headers.get(INTERNAL_AUTH_HEADER),
    message: signMessage,
  });
  if (!authCheck.ok) {
    return jsonReply({ ok: false, error: authCheck.error }, authCheck.status);
  }

  const stub = env.STORE.getByName('d4t4-primary');
  const forwarded = new Request(request.url, {
    method: request.method,
    headers: { 'Content-Type': 'application/json' },
    ...(request.method === 'GET' ? {} : { body: bodyText }),
  });
  return stub.fetch(forwarded);
}

export default {
  fetch(request, env) {
    return handleWorkerFetch(request, env);
  },
  email(message, env, ctx) {
    ctx.waitUntil(handleInboundEmailMessage(message, env));
  },
  scheduled(controller, env, ctx) {
    const stub = env.STORE.getByName('d4t4-primary');
    const path = controller.cron === '0 7 * * 1' ? '/internal/cron/weekly' : '/internal/cron/daily';
    ctx.waitUntil(stub.fetch(`https://cleanser.internal${path}`, { method: 'POST' }));
  },
};
