# 知音 Attune × Ai4Sex 桥接说明

这个目录是完整的知音 Attune(和你单独交付的 attune-mvp 是同一份代码),外加一层「桥接」。
它让知音作为 Ai4Sex 的「知音」板块运行:

- **账号**:Ai4Sex 会员点「进入知音工作台」或点直播间,会自动登录知音,不用另外注册。
- **积分**:知音里的每一笔扣费和退款,都记到 Ai4Sex 的积分账本,一个会员只有一份余额。
- **会员等级**:按 Ai4Sex 会员等级开放功能,包括直播、AI 创作、导演台、推流和弹幕回传、网站客服。在 Ai4Sex 后台「完整知音(嵌入版)」里设置。
- **开播费**:按 Ai4Sex 规则收,默认 $5 / 小时,每 6 分钟一个单位。
- **打赏**:按 Ai4Sex 规则结算。只能用购买的积分,平台抽 30%,其余记成主播的 coin,可以提现 USDT。

**只有设置了环境变量 `AI4SEX_BRIDGE_URL` 时桥接才生效**;不设置时,知音照常作为独立产品运行(自己的注册登录、充值卡、加密货币充值都还在)。

## 运行方式

| 场景 | 命令 |
| --- | --- |
| 本机开发(在 Ai4Sex 根目录) | `pnpm dev`:会同时启动 Ai4Sex 和知音,知音在 http://localhost:3100 |
| 单独运行知音(不接 Ai4Sex) | `cd apps/attune && npm install && npm run build && npm start` |
| 正式环境(接 Ai4Sex) | `npm run build`,再按下表设好环境变量后运行 `npm run start:ai4sex` |

正式环境的环境变量:

| 变量 | 作用 |
| --- | --- |
| `AI4SEX_BRIDGE_URL` | 知音访问 Ai4Sex API 用的本机地址,例如 `http://127.0.0.1:4000`。设置了它才会开启桥接 |
| `AI4SEX_WEB_URL` | Ai4Sex 网站地址,用于登录跳转、充值和「返回 Ai4Sex」链接,例如 `https://www.你的域名` |
| `ATTUNE_BRIDGE_SECRET` | 共享密钥,**两边必须一样**。至少 32 位随机字符,正式环境必填 |
| `ATTUNE_PORT` | 知音端口,默认 3000(开发时脚本设为 3100) |
| `DATA_DIR` | 知音数据目录,包括 SQLite 数据库、上传文件和语音。**必须写完整路径**(以 `/` 开头),否则素材库预览会报错。本机开发脚本会自动设为 Ai4Sex 根目录下的 `data/attune` |
| `APP_SECRET` | 知音用来加密上游 API Key,请备份 |

Ai4Sex 的 API 这边需要:

| 变量 | 作用 |
| --- | --- |
| `ATTUNE_BRIDGE_SECRET` | 同上 |
| `ATTUNE_PUBLIC_URL` | 浏览器访问知音的地址,例如 `https://live.你的域名`;后台也可以填 |
| `ATTUNE_INTERNAL_URL` | API 访问知音的本机地址,例如 `http://127.0.0.1:3100` |

知音必须用**独立的子域名**,例如 live.你的域名。原因是它自己也用 `/api`、`/media` 这些路径,不能和 Ai4Sex 放在同一个域名下。另外,知音需要 Node.js 22.5 或以上版本。

## 子品牌 Ai4Live

嵌入 Ai4Sex 时,知音以 **Ai4Live** 的名字出现(只在设置了 `AI4SEX_BRIDGE_URL` 时生效,单独运行知音完全不受影响):

- `server/bridge.js` 用 `server/ai4live/` 里的文件替换知音的图标:`/favicon.svg`、手机桌面图标。页面标题改成「Ai4Live · Ai4Sex」,页面里加一个标记 `window.__AI4LIVE__`。
- `web/src/i18n/ai4live.js` 看到这个标记后,把品牌名换成 Ai4Live,10 种语言都有对应的副标题。
- 站点名称(`site_name`)为空时,自动设为 Ai4Live;知音后台改过站点名称的不会被覆盖。

## 升级知音(推荐做法:一条命令)

在 Ai4Sex 根目录运行:

```bash
pnpm attune:sync /路径/新版attune-mvp.zip
# 分卷压缩包:一起给
pnpm attune:sync /路径/attune-mvp-1of2.zip /路径/attune-mvp-2of2.zip
# 只补素材包的那一卷(没有代码):只合并进 refpack,不动代码
pnpm attune:sync /路径/attune-mvp-2of2.zip
```

它会依次做三件事:

1. 把当前的 `apps/attune` 备份到 `data/attune-backup-时间`(数据不动;参考素材包 `refpack/` 太大,不备份、不删除);
2. 解压新版到 `apps/attune`(新版的素材包文件合并进现有的 `refpack/`);
3. 运行 `pnpm attune:apply`,把下表的改动自动加回去。改动的原件放在 `bridge/attune/files/`,补丁脚本是 `bridge/attune/apply.mjs`。重复运行也安全,已经加过的会跳过。

如果新版知音改动了补丁要找的位置,脚本会停下来并说明是哪个文件、哪一处,需要开发同事看一下再重跑。升级后请跑 `pnpm test` 和测试报告里的检查。

**2026-11-21 已升级到知音 v0.7**,新功能的开放规则:

| 新功能 | 谁能用 |
| --- | --- |
| 演员助手(`/app/actors`) | 跟随「导演台」等级(默认黄金) |
| 场景助手(`/app/sets`) | 跟随「导演台」等级 |
| 平台素材库(素材预览、解锁购买) | 跟随「导演台 / AI 创作」等级;解锁费用从 Ai4Sex 积分扣,和其他扣费一样先预扣再确认 |
| 知音后台「素材库」 | 只限管理员(从 Ai4Sex 后台单点登录进入) |

**2026-11-27 已升级到知音 v0.8**(分卷 `attune-mvp-1of2.zip` + `attune-mvp-2of2.zip`;11-28 补齐参考素材包),新功能的开放规则:

| 新功能 | 嵌入 Ai4Sex 时 |
| --- | --- |
| Google / Apple / Discord 登录、第三方账号绑定 | **关闭**,统一用 Ai4Sex 登录(`/api/auth/oauth/*`、`/api/me/identities` 返回 403);账号设置里不显示绑定区 |
| 人机验证(登录 / 注册) | 不起作用(知音自己的登录注册已关闭) |
| LoRA 一键效果(`/api/lora`,收费) | 跟随「AI 创作 / 导演台」等级;费用从 Ai4Sex 积分扣,失败退回 |
| 参考库(`/app/refs`、`/api/reflib`)、提示词库(`/api/prompts`) | 跟随「AI 创作 / 导演台」等级;侧栏没解锁时显示 🔒 |
| 充值卡 | 仍然关闭(由 Ai4Sex 负责) |
| 存储管理、导演台审片 / 版本、自动剪辑配乐 | 照常可用(导演台按等级开放) |
| 账号对应关系 | 知音 v0.8 起会把用户「来源」字段截到 30 个字,装不下 Ai4Sex 的用户 ID。桥接登录时会补回完整 ID(旧数据也会自动修好),否则会员等级读不到、第二次进入会报错 |
| 内置参考素材包 `refpack/`(约 520 MB) | 放在 `apps/attune/refpack/`,第一次启动自动导入。**体积太大,不放进 Ai4Sex 代码包**:部署时把知音原始压缩包里的 `refpack/` 复制过去,或用 `REFPACK_DIR` 指向它 |

## 改动了知音哪些文件

下表是 `apply.mjs` 自动做的改动,供核对。新增的文件直接复制,不受新版影响。

| 文件 | 改动 |
| --- | --- |
| `server/bridge.js` | **新增**:子品牌 Ai4Live、单点登录、按会员等级开放功能、关闭知音自带的充值和登录、打赏结算、价格同步、直播列表 |
| `server/bridge-credits.js` | **新增**:积分改记到 Ai4Sex 账本;同时在知音本地账本记一笔(只做记录),这样知音里「生成失败自动退款」这类要查本地账本的逻辑也能正常退款 |
| `server/bridge-sync.js` | **新增**:同步调用工具。知音的积分函数是同步的,这样就不用改动它几十处扣费代码 |
| `server/db.js` | 文件末尾加 1 行:开启桥接时换掉 `balance` 和 `addCredits` |
| `server/auth.js` | 会话 cookie 名可配置,桥接时用 `atsid`,避免和 Ai4Sex 的 `sid` 冲突(v0.8 起登录 cookie 统一由 `setSession` 写,也一起改) |
| `server/routes.js` | 登录、注册、退出用上面的 cookie 名 |
| `server/index.js` | `express.json` 后面加 1 行 `require('./bridge').mount(app)`;端口优先读 `ATTUNE_PORT` |
| `web/src/main.jsx` | 登录页跳转到 Ai4Sex;侧栏按会员等级显示 🔒(含 v0.7 的「演员」「场景」、v0.8 的「参考库」);去掉「充值」「财务」「充值卡」菜单;加「充值 / 钱包」「返回 Ai4Sex」 |
| `web/src/pages/Customer.jsx` | 账号设置里隐藏「修改密码」和(v0.8 起)「第三方账号绑定」 |
| `web/src/pages/Public.jsx` | 观看页的登录链接带回跳地址;余额旁边加「充值」链接 |
| `web/src/i18n/ai4sex.js` + `dict.js` | **新增**桥接用到的文案(10 种语言);`dict.js` 里合并进去 |
| `package.json` | `dev` 脚本带上桥接需要的环境变量;新增 `start:ai4sex` 和 `dev:standalone` |

## 积分怎么记

- **扣费**:知音的价格可以有小数(例如 2.5 积分),记到 Ai4Sex 时**向上取整**(2.5 → 3),不会少收。知音扣费时,在 Ai4Sex 账本上做一次「预扣」,请求号是 `attune:<知音的幂等键>`,功能名是 `attune_<原因>`。超过「自动确认小时数」(默认 2 小时)后自动确认。
- **退款**:知音退款时,按原来的请求号原路退回。已经确认过的也能退。
- **开播费**:知音按分钟报扣费,Ai4Sex 只在第 0、6、12…… 分钟收一个单位,而且立即确认。
- **只在 Ai4Sex 处理的类型**:注册赠送、充值卡、充值订单、知音后台调账。这些在桥接里直接忽略;要给用户调账,请到 Ai4Sex 后台「用户」里操作。
- **平台账号不扣积分**:知音管理员(包括从 Ai4Sex 后台单点登录进来的管理员)开的直播间,算作官方主播。
