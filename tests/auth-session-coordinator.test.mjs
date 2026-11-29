import assert from "node:assert/strict";
import test from "node:test";
import {createAuthSessionCoordinator} from "../auth-session-coordinator.mjs";

const tick = () => new Promise(resolve => setImmediate(resolve));
const session = id => id ? {user:{id}} : null;

function fixture() {
  let userId = null;
  let busy = false;
  const applied = [];
  const errors = [];
  const coordinator = createAuthSessionCoordinator({
    currentUserId:() => userId,
    isBusy:() => busy,
    applySession:async value => {
      userId = value?.user?.id || null;
      applied.push(userId);
    },
    onError:error => errors.push(error)
  });
  return {
    coordinator, applied, errors,
    get userId(){ return userId; },
    set userId(value){ userId = value; },
    set busy(value){ busy = value; }
  };
}

test("an auth event received during bootstrap wins over the stale restored session", async () => {
  const state = fixture();
  state.coordinator.observe(session("account-b"));
  state.coordinator.finishBootstrap(session("account-a"));
  await tick();
  assert.equal(state.userId,"account-b");
  assert.deepEqual(state.applied,["account-b"]);
});

test("a manual sign-in during bootstrap is not applied twice", async () => {
  const state = fixture();
  state.busy = true;
  state.coordinator.observe(session("account-b"));
  state.coordinator.finishBootstrap(undefined,{includeRestoredSession:false});
  state.userId = "account-b"; // the sign-in handler applies its returned session
  state.busy = false;
  state.coordinator.flush();
  await tick();
  assert.equal(state.userId,"account-b");
  assert.deepEqual(state.applied,[]);
});

test("external account switch and sign-out replace the active account namespace", async () => {
  const state = fixture();
  state.coordinator.finishBootstrap(session("account-a"));
  await tick();
  state.coordinator.observe(session("account-b"));
  await tick();
  state.coordinator.observe(null);
  await tick();
  assert.deepEqual(state.applied,["account-a","account-b",null]);
  assert.equal(state.userId,null);
});

test("rapid auth changes discard a queued stale session", async () => {
  const state = fixture();
  state.coordinator.finishBootstrap(session("account-a"));
  await tick();
  state.coordinator.observe(session("account-b"));
  state.coordinator.observe(session("account-c"));
  await tick();
  assert.deepEqual(state.applied,["account-a","account-c"]);
  assert.equal(state.userId,"account-c");
  assert.deepEqual(state.errors,[]);
});
