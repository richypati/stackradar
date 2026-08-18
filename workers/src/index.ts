import { handleApi } from "./routes";
import { runCacheMaintenance, runProdCron } from "./lib/maintenance";
import { runP0AlertPoll } from "./lib/p0Alert";
import type { PaymentEnv } from "./lib/payments";

type WorkerEnv = PaymentEnv & { ASSETS: Fetcher };

export default {
  async fetch(request: Request, env: WorkerEnv, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (
      url.pathname.startsWith("/api/") ||
      url.pathname.startsWith("/report/") ||
      url.pathname === "/sitemap.xml" ||
      url.pathname === "/robots.txt" ||
      url.pathname === "/feed.xml" ||
      url.pathname === "/favicon.ico"
    ) {
      return handleApi(request, env, ctx);
    }
    return env.ASSETS.fetch(request);
  },

  async scheduled(controller: ScheduledController, env: WorkerEnv, ctx: ExecutionContext): Promise<void> {
    const cron = controller.cron;
    try {
      if (cron === "*/2 * * * *") {
        await runP0AlertPoll(env);
      } else if (cron === "*/30 * * * *") {
        await runCacheMaintenance(env);
      } else if (cron === "0 * * * *") {
        await runProdCron(env);
      }
    } catch (err) {
      console.error("scheduled job error:", err);
    }
  },
};
