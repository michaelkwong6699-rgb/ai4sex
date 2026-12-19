// Ai4Sex 桥接:同步 HTTP 调用。
// 知音的积分函数 balance() / addCredits() 是同步的(SQLite),为了不改动它的几十处调用,
// 这里用一个后台线程发请求、主线程用 Atomics.wait 等结果。只用于本机内网调用(几毫秒)。
const { Worker, MessageChannel, receiveMessageOnPort } = require('worker_threads');

const WORKER = `
const { workerData, parentPort } = require('worker_threads');
const { flag, port } = workerData;
parentPort.on('message', async ({ id, url, method, headers, body, timeout }) => {
  let out;
  try {
    const r = await fetch(url, { method, headers, body, signal: AbortSignal.timeout(timeout) });
    const text = await r.text();
    let data; try { data = JSON.parse(text); } catch { data = text; }
    out = { id, status: r.status, data };
  } catch (e) { out = { id, status: 0, error: String((e && e.message) || e) }; }
  port.postMessage(out);
  Atomics.add(flag, 0, 1); Atomics.notify(flag, 0);
});`;

let worker, port1, flag, seq = 0;
function boot() {
  if (worker) return;
  flag = new Int32Array(new SharedArrayBuffer(4));
  const ch = new MessageChannel();
  port1 = ch.port1;
  worker = new Worker(WORKER, { eval: true, workerData: { flag, port: ch.port2 }, transferList: [ch.port2] });
  worker.unref();
}

/** 同步请求,返回 { status, data } 或 { status: 0, error } */
function callSync(url, { method = 'GET', headers = {}, body, timeout = 5000 } = {}) {
  boot();
  const id = ++seq;
  worker.postMessage({ id, url, method, headers, body: body === undefined ? undefined : JSON.stringify(body), timeout });
  const deadline = Date.now() + timeout + 1000;
  for (;;) {
    const cur = Atomics.load(flag, 0);
    let m;
    while ((m = receiveMessageOnPort(port1))) if (m.message.id === id) return m.message; // 丢弃超时请求的迟到结果
    const left = deadline - Date.now();
    if (left <= 0) return { id, status: 0, error: 'timeout' };
    Atomics.wait(flag, 0, cur, Math.min(left, 1000));
  }
}

module.exports = { callSync };
