"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useState } from "react";
import { api } from "@/lib/api";

interface Admin { id: string; email: string; role: string; totpEnabled: boolean }
const AdminCtx = createContext<Admin | null>(null);
export const useAdmin = () => useContext(AdminCtx);

const MENU: { group: string; items: [string, string][] }[] = [
  { group: "", items: [["/", "🏠 首页"], ["/credits", "💎 积分规则中心"]] },
  { group: "用户", items: [["/users", "用户列表"], ["/auth", "登录与注册"]] },
  { group: "内容", items: [["/characters", "角色管理(大众情人)"], ["/ai-models", "AI 模型(文字 · 图片)"], ["/companion-media", "聊天语音 · 照片 · 视频"], ["/companion-memory", "记忆与亲密度"], ["/generations", "上游调用记录"]] },
  { group: "角色画布", items: [["/canvas/creations", "画布作品"], ["/canvas/options", "选项库"], ["/canvas/settings", "价格与等级"]] },
  { group: "Ai4Live 直播(知音)", items: [["/attune/embed", "完整知音(嵌入版)"], ["/attune", "直播概览"], ["/attune/hosts", "官方数字人"], ["/attune/user-hosts", "用户主播"], ["/attune/library", "动作 · 场景 · 礼物"], ["/attune/sessions", "直播记录"], ["/attune/render", "语音与数字人视频"], ["/attune/settings", "Attune 设置"]] },
  { group: "财务中心", items: [["/orders", "订单"], ["/packages", "积分包"], ["/payout", "收款设置"], ["/withdrawals", "提现审核"], ["/reconcile", "每日对账"]] },
  { group: "推广联盟", items: [["/affiliates/overview", "运营看板"], ["/affiliates/list", "联盟列表"], ["/affiliates/ranking", "联盟排名"], ["/affiliates/agents", "代理管理"], ["/affiliates/settings", "联盟设置"]] },
  { group: "内容运营", items: [["/announcements", "公告管理"]] },
  { group: "审计日志", items: [["/audit", "操作日志"], ["/login-logs", "登录日志"]] },
  { group: "系统管理", items: [["/admins", "管理员账号"], ["/settings", "系统参数"], ["/security", "两步验证"]] },
  { group: "Telegram", items: [["/telegram", "Telegram Bot"]] },
];
const ROLE_CN: Record<string, string> = { super: "超级管理员", ops: "运营", finance: "财务", support: "客服", viewer: "只读" };

export function Layout({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const [admin, setAdmin] = useState<Admin | null>(null);
  const [needMfa, setNeedMfa] = useState(false);

  useEffect(() => {
    if (path.startsWith("/login")) return;
    api<{ admin: Admin; mfa: boolean; require2fa: boolean }>("/me").then((r) => {
      setAdmin(r.admin);
      const need = r.require2fa && !(r.admin.totpEnabled && r.mfa);
      setNeedMfa(need);
      if (need && !path.startsWith("/security")) router.replace("/security");
    }).catch(() => {});
  }, [path]);

  if (path.startsWith("/login")) return <>{children}</>;
  if (!admin) return <div className="p-10 text-gray-400">加载中…</div>;

  return (
    <AdminCtx.Provider value={admin}>
      <div className="flex min-h-screen">
        <aside className="sticky top-0 h-screen w-56 shrink-0 overflow-y-auto border-e border-gray-200 bg-white">
          <div className="flex items-center gap-2 border-b border-gray-100 px-4 py-4 font-semibold">
            <img src="/brand/ai4sex-logo-light.svg" alt="Ai4Sex" className="h-7 w-auto" /> <span className="text-xs text-gray-500">管理后台</span>
          </div>
          <nav className="p-2 text-sm">
            {MENU.map((g) => (
              <div key={g.group} className="mb-2">
                {g.group && <div className="px-3 pb-1 pt-2 text-xs text-gray-400">{g.group}</div>}
                {g.items.map(([href, label]) => {
                  const active = href === "/" || href === "/attune" ? path === href : path.startsWith(href);
                  return <Link key={href} href={href} className={`block rounded-lg px-3 py-1.5 ${active ? "bg-gray-900 text-white" : "text-gray-700 hover:bg-gray-100"}`}>{label}</Link>;
                })}
              </div>
            ))}
          </nav>
        </aside>
        <div className="min-w-0 flex-1">
          <header className="flex items-center justify-end gap-3 border-b border-gray-200 bg-white px-6 py-3 text-sm">
            {needMfa && <span className="rounded bg-amber-100 px-2 py-0.5 text-amber-800">请先开启两步验证</span>}
            <span className="text-gray-500">{admin.email} · {ROLE_CN[admin.role] ?? admin.role}</span>
            <button className="btn-line" onClick={async () => { await api("/logout", { body: {} }); location.href = "/login"; }}>退出</button>
          </header>
          <main className="overflow-x-auto p-6">{children}</main>
        </div>
      </div>
    </AdminCtx.Provider>
  );
}

export function PageTitle({ title, sub, right }: { title: string; sub?: string; right?: React.ReactNode }) {
  return (
    <div className="mb-5 flex items-end justify-between">
      <div><h1 className="text-xl font-bold">{title}</h1>{sub && <p className="mt-0.5 text-sm text-gray-500">{sub}</p>}</div>
      {right}
    </div>
  );
}
