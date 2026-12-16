// Remote notebook runtimes (notebook-runtime.ts): the links people paste from a running Google Colab or Kaggle
// runtime become one normalized upstream config — server base, auth token / Colab proxy token, headers and query
// the tunnel adds — and the model-facing summary never carries a token or a signed session path.
import assert from "node:assert/strict";
import test from "node:test";
import { parseRemoteRuntime, remoteRuntimeInfo, remoteRuntimeKey, runtimeLabel, runtimeTarget } from "../src/runner/notebook-runtime.js";

test("colab: a channels WebSocket link becomes the runtime's HTTPS base plus its proxy token", () => {
  const cfg = parseRemoteRuntime(
    "colab",
    "wss://colab.research.google.com/api/kernels/abc-123/channels?session_id=s1&colab-runtime-proxy-token=ptok&colab-client-agent=code-sandboxes",
  );
  assert.equal(cfg.kind, "colab");
  assert.equal(cfg.serverUrl, "https://colab.research.google.com");
  assert.equal(cfg.proxyToken, "ptok");
  assert.equal(cfg.clientAgent, "code-sandboxes");
  assert.equal(cfg.kernelId, "abc-123");
  assert.equal(cfg.token, undefined);

  const prefixed = parseRemoteRuntime("Google-Colab", "wss://runtime.example.net/user/u1/api/kernels/k1/channels?colab-runtime-proxy-token=tok2");
  assert.equal(prefixed.serverUrl, "https://runtime.example.net/user/u1");
  assert.equal(prefixed.kernelId, "k1");
  assert.equal(prefixed.proxyToken, "tok2");
  assert.equal(prefixed.clientAgent, "web", "a missing or unusable client agent falls back to web");
});

test("colab: a bare server URL works with the proxy token pasted separately; odd agents are not forwarded", () => {
  const cfg = parseRemoteRuntime("colab", "https://colab.research.google.com/", " ptok3 ");
  assert.equal(cfg.serverUrl, "https://colab.research.google.com");
  assert.equal(cfg.proxyToken, "ptok3");
  assert.equal(cfg.kernelId, undefined);

  const weird = parseRemoteRuntime("colab", "wss://colab.research.google.com/api/kernels/k/channels?colab-runtime-proxy-token=p&colab-client-agent=bad%20agent%3Bdrop");
  assert.equal(weird.clientAgent, "web");
});

test("colab: missing proxy token, legacy tunnel links and unknown runtimes are refused in plain words", () => {
  assert.throws(() => parseRemoteRuntime("colab", ""), /Paste the Colab kernel's channels link/);
  assert.throws(() => parseRemoteRuntime("colab", "wss://colab.research.google.com/api/kernels/k/channels?session_id=1"), /proxy token/);
  assert.throws(() => parseRemoteRuntime("colab", "https://colab.research.google.com/tun/m/abc123"), /legacy tunnel/);
  assert.throws(() => parseRemoteRuntime("colab", "https://colab.research.google.com/tun/m/abc123?colab-runtime-proxy-token=p"), /legacy tunnel/);
  assert.throws(() => parseRemoteRuntime("binder", "https://example.test/proxy"), /isn't one ACode knows/);
});

test("kaggle: signed proxy URLs and channels links both normalize to the /proxy base", () => {
  const signed = parseRemoteRuntime("kaggle", ' "https://kkb-production.jupyter-proxy.kaggle.net/k/123/eyJabc.def.ghi/proxy/?token=tok123" ');
  assert.equal(signed.kind, "kaggle");
  assert.equal(signed.serverUrl, "https://kkb-production.jupyter-proxy.kaggle.net/k/123/eyJabc.def.ghi/proxy");
  assert.equal(signed.token, "tok123");
  assert.equal(signed.kernelId, undefined);

  const channels = parseRemoteRuntime(
    "KAGGLE",
    "wss://kkb-production.jupyter-proxy.kaggle.net/k/123/eyJabc.def.ghi/proxy/api/kernels/11e073f0-e82d-4029-be8d-3918f7ed1a9e/channels?session_id=sess-1",
  );
  assert.equal(channels.serverUrl, "https://kkb-production.jupyter-proxy.kaggle.net/k/123/eyJabc.def.ghi/proxy");
  assert.equal(channels.kernelId, "11e073f0-e82d-4029-be8d-3918f7ed1a9e");
  assert.equal(channels.token, undefined, "the session_id query is not mistaken for a token");

  const bareHost = parseRemoteRuntime("kaggle", "kkb-production.jupyter-proxy.kaggle.net/k/1/jwt/proxy");
  assert.equal(bareHost.serverUrl, "https://kkb-production.jupyter-proxy.kaggle.net/k/1/jwt/proxy");

  const withToken = parseRemoteRuntime("kaggle", "https://kkb-production.jupyter-proxy.kaggle.net/k/1/jwt/proxy?token=fromlink", "fromfield");
  assert.equal(withToken.token, "fromfield", "an explicit token overrides the one in the link");
});

test("kaggle: links without the /proxy base, empty input and non-web schemes are refused", () => {
  assert.throws(() => parseRemoteRuntime("kaggle", ""), /Paste Kaggle's Jupyter Server link/);
  assert.throws(() => parseRemoteRuntime("kaggle", "https://example.test/notebooks/run"), /Kaggle's Jupyter Server/);
  assert.throws(() => parseRemoteRuntime("kaggle", "https://kkb-production.jupyter-proxy.kaggle.net/k/1/jwt/other"), /Kaggle's Jupyter Server/);
  assert.throws(() => parseRemoteRuntime("kaggle", "ftp://kkb-production.jupyter-proxy.kaggle.net/k/1/jwt/proxy"), /isn't an http\(s\) or ws\(s\) link/);
  assert.throws(() => parseRemoteRuntime("kaggle", "https://not a link"), /doesn't look like a link/);
});

test("runtimeTarget: what the tunnel adds upstream for each runtime", () => {
  const colab = parseRemoteRuntime("colab", "wss://colab.research.google.com/api/kernels/k/channels?colab-runtime-proxy-token=ptok");
  assert.deepEqual(runtimeTarget(colab), {
    url: "https://colab.research.google.com",
    headers: { "X-Colab-Runtime-Proxy-Token": "ptok", "X-Colab-Client-Agent": "web" },
    query: { "colab-runtime-proxy-token": "ptok" },
  });

  const kaggle = parseRemoteRuntime("kaggle", "https://kkb-production.jupyter-proxy.kaggle.net/k/1/jwt/proxy?token=tok123");
  assert.deepEqual(runtimeTarget(kaggle), {
    url: "https://kkb-production.jupyter-proxy.kaggle.net/k/1/jwt/proxy",
    headers: { Authorization: "token tok123" },
    query: { token: "tok123" },
  });

  const kaggleSignedOnly = parseRemoteRuntime("kaggle", "https://kkb-production.jupyter-proxy.kaggle.net/k/1/jwt/proxy");
  assert.deepEqual(runtimeTarget(kaggleSignedOnly), {
    url: "https://kkb-production.jupyter-proxy.kaggle.net/k/1/jwt/proxy",
    headers: {},
    query: {},
  });
});

test("summary and keys: the UI summary carries no secret; keys distinguish credentials", () => {
  const kaggle = parseRemoteRuntime("kaggle", "wss://kkb-production.jupyter-proxy.kaggle.net/k/123/SECRET-JWT/proxy/api/kernels/kid/channels?session_id=x");
  const info = remoteRuntimeInfo(kaggle);
  assert.deepEqual(info, { kind: "kaggle", host: "kkb-production.jupyter-proxy.kaggle.net" });
  const shown = JSON.stringify(info);
  assert.ok(!shown.includes("SECRET-JWT"));
  assert.ok(!shown.includes("/k/"));
  assert.ok(!shown.includes("channels"));

  const colab = parseRemoteRuntime("colab", "wss://colab.research.google.com/api/kernels/k/channels?colab-runtime-proxy-token=SECRET-PROXY");
  assert.deepEqual(remoteRuntimeInfo(colab), { kind: "colab", host: "colab.research.google.com" });
  assert.ok(!JSON.stringify(remoteRuntimeInfo(colab)).includes("SECRET-PROXY"));

  assert.equal(remoteRuntimeKey(colab), remoteRuntimeKey({ ...colab }));
  assert.notEqual(remoteRuntimeKey(colab), remoteRuntimeKey({ ...colab, proxyToken: "another" }));
  assert.notEqual(remoteRuntimeKey(kaggle), remoteRuntimeKey({ ...kaggle, token: "t" }));

  assert.equal(runtimeLabel("colab"), "Google Colab");
  assert.equal(runtimeLabel("kaggle"), "Kaggle");
  assert.equal(runtimeLabel("local"), "This computer");
});
