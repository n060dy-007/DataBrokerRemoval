import { DurableObject } from 'cloudflare:workers';
import { createCleanserRepository } from './repository.js';

export class CleanserStore extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.repo = createCleanserRepository(ctx.storage.sql);
    ctx.blockConcurrencyWhile(async () => {
      this.repo.initSchema();
    });
  }

  async fetch() {
    return new Response(
      JSON.stringify({ ok: false, error: 'not_found' }),
      {
        status: 404,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      },
    );
  }
}

export default {
  async fetch() {
    return new Response(
      JSON.stringify({ ok: false, error: 'not_found' }),
      {
        status: 404,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        },
      },
    );
  },
};
