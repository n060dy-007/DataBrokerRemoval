import { bindings, defineConfig, defineWorker, exports, triggers } from "cf/config";

export default defineConfig({
  accountId: "fad71164914833919a2652fb5284c5c4",
  worker: defineWorker({
    name: "d4t4-cleanser",
    entrypoint: "./src/index.js",
    compatibilityDate: "2026-12-27",
    compatibilityFlags: ["nodejs_compat"],
    exports: {
      CleanserStore: exports.durableObject({ storage: "sqlite" }),
    },
    triggers: [
      triggers.scheduled({ schedule: "0 6 * * *" }),
      triggers.scheduled({ schedule: "0 7 * * 1" }),
    ],
    observability: {
      enabled: true,
      redactQueryString: true,
      logs: { enabled: true, headSamplingRate: 1 },
    },
    env: {
      STORE: bindings.durableObject({
        worker: "d4t4-cleanser",
        exportName: "CleanserStore",
      }),
      EVIDENCE: bindings.r2({ name: "d4t4-evidence" }),
      AI: bindings.ai(),
      AICRM: bindings.worker({ worker: "aicrm-web" }),
      AUTH_HUB_SITE_SLUG: bindings.text("d4t4"),
    },
  }),
});
