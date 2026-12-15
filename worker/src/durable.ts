import type { ChatReport } from "../../shared/types";
import type { OnboardingStep } from "../../shared/onboarding";
import type { Role } from "../../shared/roles";
import type { AuditEntry } from "../../shared/types";
import { DurableObject } from "cloudflare:workers";
import type { BudgetStanding, PrivacySettings } from "../../shared/privacy";
import { toIsoDate, type DateWindow } from "../../shared/time";
import type { GroupInvite, PrivateEntry } from "../../shared/types";
import { deriveAesKey, emailIndexKey, importMasterKey } from "./crypto/keys";
import { blindIndex } from "./crypto/tokens";
import { randomId } from "./crypto/encoding";
import type { Env } from "./env";
import { AppError, capture, notFound, unwrap } from "./errors";
import { EncryptedStore, type RawStorage } from "./storage/encrypted-store";
import { planDeletion, runDeletionSteps, type DeletionPorts, type DeletionStep } from "./services/account-deletion";
import { DirectChatService, directChatName } from "./services/direct-chat-service";
import { GlobalStatsService } from "./services/global-stats-service";
import { GroupService, type NewGroup, type UserRef } from "./services/group-service";
import { RegistryService, type AccountClaim } from "./services/registry-service";
import type { IncomingResult, Person } from "./services/social-service";
import { UserService, type GroupRef, type NewUser, type ProfilePatch, type ProfileViewer } from "./services/user-service";

/**
 * Thin Durable Object adapters. All business logic lives in ./services so it can
 * be unit-tested without the Workers runtime. Each object encrypts its storage
 * with its own AES-256-GCM key derived from MASTER_KEY (see crypto/keys.ts).
 *
 * Methods return RpcResult envelopes (via `capture`) because RPC drops custom error fields.
 */
abstract class EncryptedDurableObject<S> extends DurableObject<Env> {
  private storeP?: Promise<EncryptedStore>;
  private svc?: Promise<S>;
  protected abstract readonly namespace: string;
  protected abstract build(store: EncryptedStore): S;

  protected encryptedStore(): Promise<EncryptedStore> {
    this.storeP ??= (async () => {
      const master = await importMasterKey(this.env.MASTER_KEY);
      const key = await deriveAesKey(master, `do:${this.namespace}:${this.ctx.id.toString()}`);
      return new EncryptedStore(this.ctx.storage as unknown as RawStorage, key);
    })();
    return this.storeP;
  }

  protected service(): Promise<S> {
    this.svc ??= this.encryptedStore().then((store) => this.build(store));
    return this.svc;
  }
}

export class RegistryDO extends EncryptedDurableObject<RegistryService> {
  protected readonly namespace = "registry";
  protected build(store: EncryptedStore) {
    return new RegistryService(store);
  }
  async claimAccount(c: AccountClaim) { return capture(async () => (await this.service()).claimAccount(c)); }
  async releaseAccount(c: AccountClaim) { return capture(async () => (await this.service()).releaseAccount(c)); }
  async isUsernameAvailable(u: string) { return capture(async () => (await this.service()).isUsernameAvailable(u)); }
  async lookupUsername(u: string) { return capture(async () => (await this.service()).lookupUsername(u)); }
  async lookupEmail(i: string) { return capture(async () => (await this.service()).lookupEmail(i)); }
  async lookupGoogle(i: string) { return capture(async () => (await this.service()).lookupGoogle(i)); }
  async linkGoogle(i: string, userId: string) { return capture(async () => (await this.service()).linkGoogle(i, userId)); }
  async registerGroup(id: string, code: string) { return capture(async () => (await this.service()).registerGroup(id, code)); }
  async listActiveGroups() { return capture(async () => (await this.service()).listActiveGroups()); }
  async listUsers(prefix: string, after: string | null, limit: number) { return capture(async () => (await this.service()).listUsers(prefix, after, limit)); }
  async setStaffRole(userId: string, role: Role) { return capture(async () => (await this.service()).setStaffRole(userId, role)); }
  async staffRole(userId: string) { return capture(async () => (await this.service()).staffRole(userId)); }
  async addReport(r: ChatReport, now: number) { return capture(async () => (await this.service()).addReport(r, now)); }
  async listReports(which: "open" | "closed", limit: number) { return capture(async () => (await this.service()).listReports(which, limit)); }
  async getReport(id: string) { return capture(async () => (await this.service()).getReport(id)); }
  async resolveReport(id: string, status: "resolved" | "dismissed", by: { userId: string; username: string }, note: string, now: number) {
    return capture(async () => (await this.service()).resolveReport(id, status, by, note, now));
  }
  async listStaff() { return capture(async () => (await this.service()).listStaff()); }
  async claimOwner(userId: string) { return capture(async () => (await this.service()).claimOwner(userId)); }
  async audit(entry: AuditEntry) { return capture(async () => (await this.service()).audit(entry)); }
  async listAudit(limit: number, before: number | null) { return capture(async () => (await this.service()).listAudit(limit, before)); }
  async retireGroup(id: string) { return capture(async () => (await this.service()).retireGroup(id)); }
  async addRecurringUser(userId: string) { return capture(async () => (await this.service()).addRecurringUser(userId)); }
  async removeRecurringUser(userId: string) { return capture(async () => (await this.service()).removeRecurringUser(userId)); }
  async listRecurringUsers() { return capture(async () => (await this.service()).listRecurringUsers()); }
  async setInvite(code: string, id: string) { return capture(async () => (await this.service()).setInvite(code, id)); }
  async lookupInvite(code: string) { return capture(async () => (await this.service()).lookupInvite(code)); }
  async forgetGroup(id: string, code: string | null) { return capture(async () => (await this.service()).forgetGroup(id, code)); }
  async deleteInvite(code: string) { return capture(async () => (await this.service()).deleteInvite(code)); }
}

export class UserDO extends EncryptedDurableObject<UserService> {
  protected readonly namespace = "user";
  protected build(store: EncryptedStore) {
    return new UserService(store);
  }
  async create(u: NewUser) { return capture(async () => (await this.service()).create(u)); }
  async getMe() { return capture(async () => (await this.service()).getMe()); }
  async updateProfile(p: ProfilePatch) { return capture(async () => (await this.service()).updateProfile(p)); }
  async getPasswordHash(now: number, client: string) { return capture(async () => (await this.service()).getPasswordHash(now, client)); }
  async recordLoginResult(ok: boolean, now: number, client: string) { return capture(async () => (await this.service()).recordLoginResult(ok, now, client)); }
  async requestPasswordReset(now: number) { return capture(async () => (await this.service()).requestPasswordReset(now)); }
  async checkPasswordReset(token: unknown, now: number) { return capture(async () => (await this.service()).checkPasswordReset(token, now)); }
  async completePasswordReset(token: unknown, hash: string, now: number) {
    return capture(async () => (await this.service()).completePasswordReset(token, hash, now));
  }
  async setGoogleLinked(googleIndex: string) { return capture(async () => (await this.service()).setGoogleLinked(googleIndex)); }
  async isActive() { return capture(async () => (await this.service()).isActive()); }
  async onboardingView() { return capture(async () => (await this.service()).onboardingView()); }
  async saveOnboardingStep(step: OnboardingStep, body: unknown) { return capture(async () => (await this.service()).saveOnboardingStep(step, body)); }
  async skipOnboardingStep(step: OnboardingStep) { return capture(async () => (await this.service()).skipOnboardingStep(step)); }
  async finishOnboarding(now: number) { return capture(async () => (await this.service()).finishOnboarding(now)); }
  async role() { return capture(async () => (await this.service()).role()); }
  async setRole(role: Role) { return capture(async () => (await this.service()).setRole(role)); }
  async suspend(reason: string, byUserId: string, now: number) { return capture(async () => (await this.service()).suspend(reason, byUserId, now)); }
  async unsuspend() { return capture(async () => (await this.service()).unsuspend()); }
  async adminSummary(includeEmail: boolean) { return capture(async () => (await this.service()).adminSummary(includeEmail)); }
  async revokeSessions() { return capture(async () => (await this.service()).revokeSessions()); }
  async sessionVersion() { return capture(async () => (await this.service()).sessionVersion()); }
  async isSessionValid(version: number) { return capture(async () => (await this.service()).isSessionValid(version)); }
  async liveConnectionTargets() { return capture(async () => (await this.service()).liveConnectionTargets()); }
  async staffAlertContact() { return capture(async () => (await this.service()).staffAlertContact()); }
  async getNotificationEmail() { return capture(async () => (await this.service()).getNotificationEmail()); }
  async addEntry(e: PrivateEntry) { return capture(async () => (await this.service()).addEntry(e)); }
  async listEntries() { return capture(async () => (await this.service()).listEntries()); }
  async deleteEntry(id: string, now: number) { return capture(async () => (await this.service()).deleteEntry(id, now)); }
  async listGroups() { return capture(async () => (await this.service()).listGroups()); }
  async addGroup(g: GroupRef) { return capture(async () => (await this.service()).addGroup(g)); }
  async removeGroup(id: string) { return capture(async () => (await this.service()).removeGroup(id)); }
  async getPublicProfile(viewer: ProfileViewer | undefined, now: number, standings: BudgetStanding[]) {
    return capture(async () => (await this.service()).getPublicProfile(viewer, now, standings));
  }
  async setPrivacy(p: PrivacySettings) { return capture(async () => (await this.service()).updateProfile({ privacy: p })); }

  // ----- friends & blocks (see services/social-service.ts) -----
  private async social() { return (await this.service()).social; }
  async socialSummary() { return capture(async () => (await this.social()).summary()); }
  async isFriend(id: string) { return capture(async () => (await this.social()).isFriend(id)); }
  async isBlocking(id: string) { return capture(async () => (await this.social()).isBlocking(id)); }
  async blockedIds() { return capture(async () => (await this.social()).blockedIds()); }
  async checkOutgoing(meId: string, to: Person) { return capture(async () => (await this.social()).checkOutgoing(meId, to)); }
  async receiveRequest(from: Person, now: number) { return capture(async () => (await this.social()).receiveRequest(from, now)); }
  async recordOutgoing(to: Person, r: IncomingResult, now: number) { return capture(async () => (await this.social()).recordOutgoing(to, r, now)); }
  async acceptIncoming(fromId: string, now: number) { return capture(async () => (await this.social()).acceptIncoming(fromId, now)); }
  async confirmAccepted(by: Person, now: number) { return capture(async () => (await this.social()).confirmAccepted(by, now)); }
  async sever(id: string) { return capture(async () => (await this.social()).sever(id)); }
  async removeIncoming(id: string) { return capture(async () => (await this.social()).removeIncoming(id)); }
  async block(meId: string, target: Person, now: number) { return capture(async () => (await this.social()).block(meId, target, now)); }
  async unblock(id: string) { return capture(async () => (await this.social()).unblock(id)); }
  async noteBlockedBy(id: string) { return capture(async () => (await this.social()).noteBlockedBy(id)); }
  async removeBlockedBy(id: string) { return capture(async () => (await this.social()).removeBlockedBy(id)); }
  async receiveGroupInvite(i: GroupInvite) { return capture(async () => (await this.social()).receiveGroupInvite(i)); }
  async getGroupInvite(groupId: string) { return capture(async () => (await this.social()).getGroupInvite(groupId)); }
  async removeGroupInvite(groupId: string) { return capture(async () => (await this.social()).removeGroupInvite(groupId)); }

  // ----- personal budgeting (see services/spending-service.ts) -----
  private async spending() { return (await this.service()).spending; }
  async addSpending(raw: unknown, id: string, now: number) { return capture(async () => (await this.spending()).addEntry(raw, id, now)); }
  async spendingLedger(range: DateWindow) { return capture(async () => (await this.spending()).ledger(range)); }
  async deleteSpending(date: string, id: string, now: number) { return capture(async () => (await this.spending()).deleteEntry(date, id, now)); }
  async checkIn(date: string, now: number) { return capture(async () => (await this.spending()).checkIn(date, now)); }
  async removeCheckIn(date: string, now: number) { return capture(async () => (await this.spending()).removeCheckIn(date, now)); }
  async spendingSetup() { return capture(async () => (await this.spending()).setup()); }
  async addSpendingSubcategory(raw: { label?: unknown; parentId?: unknown }) { return capture(async () => (await this.spending()).addSubcategory(raw)); }
  async removeSpendingSubcategory(id: string) { return capture(async () => (await this.spending()).removeSubcategory(id)); }
  async setSpendingEssentials(raw: unknown) { return capture(async () => (await this.spending()).setEssentials(raw)); }
  async setMonthlyBudget(raw: unknown) { return capture(async () => (await this.spending()).setMonthlyBudget(raw)); }
  async addRecurringRule(raw: unknown, id: string, now: number) { return capture(async () => (await this.spending()).addRule(raw, id, now)); }
  async removeRecurringRule(id: string) { return capture(async () => (await this.spending()).removeRule(id)); }
  async runRecurring(now: number) { return capture(async () => (await this.spending()).runRecurring(now)); }

  // ----- direct-message inbox -----
  async listConversations() { return capture(async () => (await this.service()).inbox.list()); }
  async touchConversation(peer: Person, at: number, fromPeer: boolean) { return capture(async () => (await this.service()).inbox.touch(peer, at, fromPeer)); }
  async markConversationRead(peerId: string) { return capture(async () => (await this.service()).inbox.markRead(peerId)); }

  // ----- account deletion -----

  async forgetUser(userId: string) { return capture(async () => (await this.service()).forgetUser(userId)); }

  /**
   * Deletes this account. Synchronously: frees the username/email/Google login and erases
   * everything stored here (so every session stops working). Then a background job, run by
   * alarms in batches, purges the account from groups, other people and conversations.
   */
  async deleteAccount(userId: string, now: number) {
    return capture(async () => {
      const svc = await this.service();
      if (!(await svc.isActive())) throw notFound("User not found");
      const data = await svc.collectForDeletion();
      const emailIndex = await blindIndex(await emailIndexKey(await importMasterKey(this.env.MASTER_KEY)), data.email);
      await unwrap(this.registry().setStaffRole(userId, "user"));
      await unwrap(
        this.registry().releaseAccount({ userId, username: data.username, emailIndex, ...(data.googleIndex ? { googleIndex: data.googleIndex } : {}) }),
      );
      const steps = planDeletion({ ...data, today: toIsoDate(now) });
      await this.ctx.storage.deleteAll();
      await (await this.encryptedStore()).put("deletion", { userId, steps } satisfies DeletionJob);
      await this.ctx.storage.setAlarm(Date.now());
      return { steps: steps.length };
    });
  }

  override async alarm(): Promise<void> {
    const store = await this.encryptedStore();
    const job = await store.get<DeletionJob>("deletion");
    if (!job) return;
    const { remaining, error } = await runDeletionSteps(job.steps, this.deletionPorts(job.userId), DELETION_BATCH);
    if (remaining.length === 0) {
      await this.ctx.storage.deleteAll();
      return;
    }
    await store.put("deletion", { ...job, steps: remaining } satisfies DeletionJob);
    if (error) console.error("account deletion step failed; retrying in a minute", error instanceof Error ? error.message : "unknown");
    await this.ctx.storage.setAlarm(Date.now() + (error ? 60_000 : 1_000));
  }

  private registry() {
    return this.env.REGISTRY.get(this.env.REGISTRY.idFromName("global"));
  }

  private deletionPorts(userId: string): DeletionPorts {
    const env = this.env;
    return {
      subtractGlobal: async (categoryId, date, cents, entries) =>
        void (await unwrap(env.GLOBAL_STATS.get(env.GLOBAL_STATS.idFromName("global")).record(categoryId, -cents, date, -entries))),
      purgeGroup: async (groupId) => {
        const r = await unwrap(env.GROUPS.get(env.GROUPS.idFromName(groupId)).purgeUser(userId));
        if (r.empty) await unwrap(this.registry().forgetGroup(groupId, r.inviteCode));
      },
      forgetPerson: async (otherId) => void (await unwrap(env.USERS.get(env.USERS.idFromName(otherId)).forgetUser(userId))),
      deleteConversation: async (peerId) =>
        void (await unwrap(env.DIRECT_CHATS.get(env.DIRECT_CHATS.idFromName(directChatName(userId, peerId))).wipe())),
    };
  }
}

/** Steps per alarm run: each run gets its own subrequest budget, far above this. */
const DELETION_BATCH = 50;

interface DeletionJob {
  userId: string;
  steps: DeletionStep[];
}

/**
 * One per pair of users (see directChatName). New messages are pushed to both people's
 * open sockets. Sockets are receive-only: sending goes through the Worker's REST route,
 * which checks that the two are still friends first.
 */
export class DirectChatDO extends EncryptedDurableObject<DirectChatService> {
  protected readonly namespace = "dm";
  protected build(store: EncryptedStore) {
    return new DirectChatService(store);
  }
  async list(userId: string, before: number | null, limit: number) { return capture(async () => (await this.service()).list(userId, before, limit)); }
  async removeMessage(id: string) { return capture(async () => (await this.service()).removeMessage(id)); }
  async getMessage(viewerId: string, id: string) { return capture(async () => (await this.service()).getMessage(viewerId, id)); }
  async send(from: Person, to: Person, text: string, now: number) {
    return capture(async () => {
      const msg = await (await this.service()).post(from, to, text, randomId(), now);
      const payload = JSON.stringify({ type: "message", message: msg });
      for (const ws of this.ctx.getWebSockets()) {
        try {
          ws.send(payload);
        } catch {
          // Already closed; the runtime cleans it up.
        }
      }
      return msg;
    });
  }

  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade") !== "websocket") return new Response("Expected WebSocket", { status: 426 });
    // Set by the API Worker after authenticating; this object isn't reachable from the internet.
    const userId = request.headers.get("X-User-Id");
    if (!userId) return new Response("Unauthorized", { status: 401 });
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1], [userId]);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  override async webSocketMessage(): Promise<void> {
    // Receive-only.
  }

  /** Closes a signed-out user's live connections; the browser rechecks its session on SIGNED_OUT_CLOSE. */
  async disconnectUser(userId: string) {
    return capture(() => closeSockets(this.ctx, userId, SIGNED_OUT_CLOSE, "Signed out"));
  }

  /** Account deletion: erases the whole conversation and disconnects both people. */
  async wipe() {
    return capture(async () => {
      for (const ws of this.ctx.getWebSockets()) ws.close(4004, "Conversation deleted");
      await this.ctx.storage.deleteAll();
    });
  }

  override async webSocketClose(ws: WebSocket, code: number): Promise<void> {
    ws.close(code === 1005 ? 1000 : code, "closing");
  }
}

export class GlobalStatsDO extends EncryptedDurableObject<GlobalStatsService> {
  protected readonly namespace = "global";
  protected build(store: EncryptedStore) {
    return new GlobalStatsService(store);
  }
  async record(cat: string, cents: number, date: string, entries: number) { return capture(async () => (await this.service()).record(cat, cents, date, entries)); }
  async publish(now: number) { return capture(async () => (await this.service()).publish(now)); }
  async get() { return capture(async () => (await this.service()).get()); }
}

interface SocketInfo {
  userId: string;
  username: string;
}

export class GroupDO extends EncryptedDurableObject<GroupService> {
  protected readonly namespace = "group";
  protected build(store: EncryptedStore) {
    return new GroupService(store);
  }
  async create(g: NewGroup) { return capture(async () => (await this.service()).create(g)); }
  async summary(now: number) { return capture(async () => (await this.service()).summary(now)); }
  async detail(userId: string, now: number) { return capture(async () => (await this.service()).detail(userId, now)); }
  async invitePreview(code: string, now: number) { return capture(async () => (await this.service()).invitePreview(code, now)); }
  async join(u: UserRef, code: string, now: number, budgetCents?: unknown) { return capture(async () => (await this.service()).join(u, code, now, budgetCents)); }
  async preview(now: number) { return capture(async () => (await this.service()).preview(now)); }
  async leave(userId: string) {
    return capture(async () => {
      await (await this.service()).leave(userId);
      // Someone who left must stop receiving the group's chat immediately.
      for (const ws of this.ctx.getWebSockets(userId)) ws.close(4004, "Left group");
    });
  }
  /** Closes a signed-out user's live connections; the browser rechecks its session on SIGNED_OUT_CLOSE. */
  async disconnectUser(userId: string) {
    return capture(() => closeSockets(this.ctx, userId, SIGNED_OUT_CLOSE, "Signed out"));
  }
  async checkFriendInvite(inviterId: string, targetId: string, now: number) {
    return capture(async () => (await this.service()).checkFriendInvite(inviterId, targetId, now));
  }
  async joinByFriendInvite(u: UserRef, inviterId: string, now: number, budgetCents?: unknown) {
    return capture(async () => (await this.service()).joinByFriendInvite(u, inviterId, now, budgetCents));
  }
  async updateBudgetRules(userId: string, raw: unknown, now: number) { return capture(async () => (await this.service()).updateBudgetRules(userId, raw, now)); }
  async addBudgetSubcategory(userId: string, raw: { label?: unknown; parentId?: unknown; counts?: unknown }, now: number) {
    return capture(async () => (await this.service()).addBudgetSubcategory(userId, raw, now));
  }
  async budgetPushTarget(userId: string, now: number) { return capture(async () => (await this.service()).budgetPushTarget(userId, now)); }
  async receiveBudgetDays(userId: string, days: unknown, now: number) { return capture(async () => (await this.service()).receiveBudgetDays(userId, days, now)); }
  async spending(userId: string) { return capture(async () => (await this.service()).spending(userId)); }
  async budgetStanding(userId: string) { return capture(async () => (await this.service()).budgetStanding(userId)); }
  async hideBudgetSplit(userId: string) { return capture(async () => (await this.service()).hideBudgetSplit(userId)); }
  async setMyBudget(userId: string, raw: unknown, now: number) { return capture(async () => (await this.service()).setMyBudget(userId, raw, now)); }
  /** Account deletion: see GroupService.purgeUser. Wipes the object entirely if nobody is left. */
  async purgeUser(userId: string) {
    return capture(async () => {
      const r = await (await this.service()).purgeUser(userId);
      for (const ws of this.ctx.getWebSockets(r.empty ? undefined : userId)) ws.close(4004, "Account deleted");
      if (r.empty) await this.ctx.storage.deleteAll();
      return r;
    });
  }
  async rotateInvite(userId: string, code: string) { return capture(async () => (await this.service()).rotateInvite(userId, code)); }
  async setTrackExpenses(userId: string, on: boolean, now: number) { return capture(async () => (await this.service()).setTrackExpenses(userId, on, now)); }
  async addCategory(userId: string, label: string, now: number) { return capture(async () => (await this.service()).addCategory(userId, label, now)); }
  async addEntry(u: UserRef, e: { id: string; createdAt: number } & Record<string, unknown>, now: number) {
    return capture(async () => (await this.service()).addEntry(u, e, now));
  }
  async removeEntry(userId: string, id: string, now: number) { return capture(async () => (await this.service()).removeEntry(userId, id, now)); }
  async listEntries(userId: string) { return capture(async () => (await this.service()).listEntries(userId)); }
  async snapshots(userId: string) { return capture(async () => (await this.service()).snapshots(userId)); }
  async tick(now: number) { return capture(async () => (await this.service()).tick(now)); }
  async getMessage(userId: string, id: string) { return capture(async () => (await this.service()).getMessage(userId, id)); }
  async listMessages(userId: string, before: number | null, limit: number) {
    return capture(async () => (await this.service()).listMessages(userId, before, limit));
  }
  async sendMessage(u: UserRef, text: string) {
    return capture(async () => {
      const msg = await (await this.service()).postMessage(u, text, randomId(), Date.now());
      this.broadcast({ type: "message", message: msg });
      return msg;
    });
  }

  // ----- WebSocket chat (Hibernation API: idle sockets cost nothing) -----

  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade") !== "websocket") return new Response("Expected WebSocket", { status: 426 });
    // These headers are set by the API Worker after it authenticates the session;
    // the Durable Object is not reachable from the internet directly.
    const userId = request.headers.get("X-User-Id");
    const username = request.headers.get("X-Username");
    if (!userId || !username) return new Response("Unauthorized", { status: 401 });
    if (!(await (await this.service()).isMember(userId))) return new Response("Not found", { status: 404 });

    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    this.ctx.acceptWebSocket(server, [userId]);
    server.serializeAttachment({ userId, username } satisfies SocketInfo);
    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer): Promise<void> {
    const info = ws.deserializeAttachment() as SocketInfo | null;
    if (!info || typeof data !== "string" || data.length > 8_192) return;
    let parsed: { type?: string; text?: unknown };
    try {
      parsed = JSON.parse(data);
    } catch {
      return;
    }
    if (parsed.type !== "send") return;
    try {
      const msg = await (await this.service()).postMessage(info, parsed.text, randomId(), Date.now());
      this.broadcast({ type: "message", message: msg });
    } catch (e) {
      const error = e instanceof AppError ? e.message : "Message failed";
      ws.send(JSON.stringify({ type: "error", error }));
      if (e instanceof AppError && e.status === 404) ws.close(4004, "Not a member");
    }
  }

  override async webSocketClose(ws: WebSocket, code: number): Promise<void> {
    ws.close(code === 1005 ? 1000 : code, "closing");
  }

  private broadcast(payload: unknown): void {
    const text = JSON.stringify(payload);
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(text);
      } catch {
        // Socket already closed; the runtime will clean it up.
      }
    }
  }
}

/** WebSocket close code telling the browser its session was ended elsewhere (see web Chat). */
export const SIGNED_OUT_CLOSE = 4001;

function closeSockets(ctx: DurableObjectState, tag: string, code: number, reason: string): void {
  for (const ws of ctx.getWebSockets(tag)) {
    try {
      ws.close(code, reason);
    } catch {
      // Already closing.
    }
  }
}
