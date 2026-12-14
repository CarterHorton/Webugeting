import { handleRequest } from "./app";
import { runDaily } from "./cron";
import { emailSenderFor } from "./email";
import type { Env } from "./env";
import { unwrap } from "./errors";
import { syncUserSpending } from "./spending-sync";

export { DirectChatDO, GlobalStatsDO, GroupDO, RegistryDO, UserDO } from "./durable";

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    return handleRequest(request, env, (p) => ctx.waitUntil(p));
  },

  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    const registry = env.REGISTRY.get(env.REGISTRY.idFromName("global"));
    const stats = env.GLOBAL_STATS.get(env.GLOBAL_STATS.idFromName("global"));
    const email = emailSenderFor(env);
    const job = runDaily(
      {
        publishGlobal: async (now) => void (await unwrap(stats.publish(now))),
        listActiveGroups: () => unwrap(registry.listActiveGroups()),
        tickGroup: (id, now) => unwrap(env.GROUPS.get(env.GROUPS.idFromName(id)).tick(now)),
        retireGroup: (id) => unwrap(registry.retireGroup(id)),
        getNotificationEmail: (userId) => unwrap(env.USERS.get(env.USERS.idFromName(userId)).getNotificationEmail()),
        sendEmail: (msg) => email.send(msg),
        groupUrl: (id) => `${env.APP_ORIGIN}/groups/${id}`,
        listRecurringUsers: () => unwrap(registry.listRecurringUsers()),
        runRecurring: (userId, now) => unwrap(env.USERS.get(env.USERS.idFromName(userId)).runRecurring(now)),
        forgetRecurringUser: (userId) => unwrap(registry.removeRecurringUser(userId)),
        syncSpending: async (userId, dates, now) => void (await syncUserSpending(env, userId, dates, now)),
      },
      controller.scheduledTime,
    ).then((report) => console.log("daily job", JSON.stringify({ ...report, errors: report.errors.length })));
    ctx.waitUntil(job);
    await job;
  },
} satisfies ExportedHandler<Env>;
