// node --test tests/chatgpt-cache.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { createChatGPTCache } from "../frontend/src/lib/chatgptCache.ts";

const account = active => ({ active, accounts: active ? [{ id: active, label: active }] : [] });
const quota = remaining => ({ windows: [{ remaining, minutes: 300, reset: null }] });
function setup() {
  let clock = 1000;
  const calls = [];
  const replies = {
    status: () => account("A"), logout: () => account(""), login: () => account("A"),
    models: client => ({ models: [{ id: client + "-model" }] }),
    "quota-read": () => quota(80),
  };
  const cache = createChatGPTCache(async (action, client) => {
    calls.push(action);
    return replies[action](client);
  }, () => clock);
  return { ...cache, calls, replies, advance: n => { clock += n; } };
}

test("revisits share in-flight requests and respect per-resource TTLs", async () => {
  const c = setup();
  await Promise.all([c.refresh(), c.refresh()]);
  await Promise.all([c.loadQuota(), c.loadQuota()]);
  await c.refresh();
  await c.loadQuota();
  assert.deepEqual(c.calls, ["status", "models", "quota-read"]);
  c.advance(61000);
  await c.refresh();
  await c.loadQuota();
  assert.deepEqual(c.calls.slice(3), ["status", "quota-read"]);
  c.advance(240000);
  await c.refresh();
  assert.deepEqual(c.calls.slice(-2), ["status", "models"]);
  await c.refresh(true);
  assert.equal(c.calls.length, 9);
});

test("network failures keep the last good models and quota until retry", async () => {
  const c = setup();
  await c.refresh();
  await c.loadQuota();
  const original = c.snapshot();
  c.replies.models = c.replies["quota-read"] = () => { throw Error("offline"); };
  await c.refresh(true);
  await c.loadQuota(true);
  assert.equal(c.snapshot().modelError, "offline");
  assert.equal(c.snapshot().quotaError, "offline");
  assert.equal(c.snapshot().models, original.models);
  assert.equal(c.snapshot().quota, original.quota);
  c.replies.status = c.replies.models;
  await c.refresh(true);
  assert.equal(c.snapshot().session.active, "A");
  assert.equal(c.snapshot().sessionError, "offline");
});

test("logout and re-login discard a previous request for the same account", async () => {
  const c = setup();
  await c.refresh();
  const later = Promise.withResolvers();
  c.replies["quota-read"] = () => later.promise;
  const pending = c.loadQuota();
  await c.authenticate("logout");
  assert.equal(c.snapshot().models, undefined);
  await c.authenticate("login");
  c.replies["quota-read"] = () => quota(10);
  await c.loadQuota();
  later.resolve(quota(99));
  await pending;
  assert.deepEqual(c.snapshot().quota, quota(10));
});

test("a new workspace never inherits another account's data", async () => {
  const c = setup();
  await c.refresh();
  await c.loadQuota();
  c.replies.status = () => account("B");
  await c.refresh(true);
  assert.deepEqual(c.snapshot().models, [{ id: "B-model" }]);
  assert.equal(c.snapshot().quota, undefined);
  c.replies["quota-read"] = () => { throw Error("请先登录 ChatGPT。"); };
  await c.loadQuota();
  assert.equal(c.snapshot().session.active, "");
  assert.equal(c.snapshot().models, undefined);
});

test("usage and a quota window reset invalidate a fresh reading", async () => {
  const c = setup();
  await c.refresh();
  c.replies["quota-read"] = () => ({ windows: [{ remaining: 50, reset: 3 }] });
  await c.loadQuota();
  c.advance(2000);
  await c.loadQuota();
  c.replies["quota-read"] = () => quota(45);
  await c.loadQuota();
  c.invalidateQuota();
  await c.loadQuota();
  assert.equal(c.calls.filter(a => a === "quota-read").length, 4);
});


test("an HTTP failure without status text is still marked stale", async () => {
  const c = setup();
  await c.refresh();
  await c.loadQuota();
  c.replies["quota-read"] = () => { throw new Error(""); };
  await c.loadQuota(true);
  assert.ok(c.snapshot().quotaError);
  assert.deepEqual(c.snapshot().quota, quota(80));
});

test("cold start shows saved values immediately, then verifies and refreshes", async () => {
  const c = setup();
  const status = Promise.withResolvers();
  c.replies.status = () => status.promise;
  c.restore({ client: "A", models: [{ id: "prior" }], quota: quota(55) });
  const checking = c.refresh();
  assert.equal(c.snapshot().restored, true);
  assert.deepEqual(c.snapshot().quota, quota(55));
  assert.equal(c.snapshot().models[0].id, "prior");
  assert.deepEqual(c.calls, ["status"]);
  status.resolve(account("A"));
  await checking;
  await c.loadQuota();
  assert.deepEqual(c.calls, ["status", "models", "quota-read"]);
  assert.equal(c.snapshot().restored, false);
  assert.equal(c.snapshot().models[0].id, "A-model");
  assert.deepEqual(c.snapshot().quota, quota(80));
});

test("an offline launch retains the last reading, logout rejects delayed hydration", async () => {
  const c = setup();
  const prior = { client: "A", quota: quota(41) };
  c.restore(prior);
  c.replies.status = () => { throw Error("offline"); };
  await c.refresh();
  assert.equal(c.snapshot().restored, true);
  assert.deepEqual(c.snapshot().quota, quota(41));
  await c.authenticate("logout");
  c.restore(prior);
  assert.equal(c.snapshot().quota, undefined);
  assert.equal(c.snapshot().session.active, "");
});
