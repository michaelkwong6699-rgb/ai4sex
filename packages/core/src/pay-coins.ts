import { sha256 } from "@noble/hashes/sha2.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";

/** 可以收的稳定币。network = 后台填哪一个收款地址(USDT 和 USDC 的 BEP20 共用一个地址) */
export const PAY_COINS = [
  { key: "usdttrc20", coin: "USDT", network: "TRC20", address: "trc20" },
  { key: "usdtbsc", coin: "USDT", network: "BEP20", address: "bep20" },
  { key: "usdcbsc", coin: "USDC", network: "BEP20", address: "bep20" },
] as const;
export type PayCoinKey = (typeof PAY_COINS)[number]["key"];
export type PayoutNetwork = "trc20" | "bep20";

/** 代币合约地址:常被误当成收款地址复制,转进去就找不回来 */
const CONTRACTS = new Set([
  "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t", // USDT TRC20
  "0x55d398326f99059ff775485246999027b3197955", // USDT BEP20
  "0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d", // USDC BEP20
]);

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/** 波场地址:base58 解码后 21 字节(0x41 开头)+ 4 字节校验 */
function validTron(a: string) {
  if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(a)) return false;
  let n = 0n;
  for (const c of a) n = n * 58n + BigInt(B58.indexOf(c));
  const hex = n.toString(16).padStart(50, "0");
  if (hex.length !== 50 || !hex.startsWith("41")) return false;
  const bytes = Uint8Array.from(Buffer.from(hex, "hex"));
  return bytesToHex(sha256(sha256(bytes.slice(0, 21)))).slice(0, 8) === hex.slice(42);
}

/** BEP20 地址:大小写混写时带校验(EIP-55),全小写或全大写只能查格式 */
function validEvm(a: string) {
  if (!/^0x[0-9a-fA-F]{40}$/.test(a) || /^0x0+$/.test(a)) return false;
  const body = a.slice(2), low = body.toLowerCase();
  if (body === low || body === body.toUpperCase()) return true;
  const h = bytesToHex(keccak_256(utf8ToBytes(low)));
  return [...low].every((c, i) => body[i] === (parseInt(h[i]!, 16) >= 8 ? c.toUpperCase() : c));
}

/** 收款地址有问题时返回错误码,没问题返回 null */
export function payoutAddressProblem(network: PayoutNetwork, address: string): "INVALID_ADDRESS" | "CONTRACT_ADDRESS" | null {
  if (!(network === "trc20" ? validTron(address) : validEvm(address))) return "INVALID_ADDRESS";
  return CONTRACTS.has(network === "trc20" ? address : address.toLowerCase()) ? "CONTRACT_ADDRESS" : null;
}
