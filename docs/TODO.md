# TODO

只保留未完成项。已完成的记录和完整背景见 [archive/TODO-history.md](archive/TODO-history.md)。

## 管理员特性：后续可做

- 4 个新 backend 模块（audit / cleanup / healthcheck / admin_tasks）的单元测试还没写
- README §9.6 Admin 段落只写到 CP3，没收录 A1–A9 这一批
- pmet.online 生产服务器：A1 brute-force 防护 + token 轮换 UI 上线后还需要手动同步部署
- SettingsCard 清空 number 输入再 Save **不会**真把后端的 `minhash_threshold` / `result_retention_days` 设回 null —— 前端传 `null` 时后端 `if payload.X is not None` 跳过赋值。要么前端发哨兵值 `0`、要么后端区分 "missing" vs "explicit null"（用 Pydantic `Field(default=...)` + `model_fields_set`）

<a id="admin-1"></a>

#### A1 / `/admin/login` brute-force 防护

**风险**：[admin.py:64-80](../apps/pmet_backend/api/routes/admin.py#L64-L80) 的 POST 没有任何节流。攻击者可以爆 token 字典/弱 token，速度只受网络 RTT 限制。`hmac.compare_digest` 防的是计时侧信道、不是速率。

**思路**：在 process-local 维护 `dict[ip, [失败次数, 第一次失败时间]]`，超阈值（5 / 5 min）后 60s 锁。上 nginx 才完美（多 worker / 分布式），但单 worker 部署用内存就够。

**完成条件**：5 次 401 后第 6 次返回 429，单测覆盖 reset 窗口 + 成功登录清零计数。

<a id="admin-2"></a>

#### A2 / Admin 操作审计日志

**为什么**：Terminate / settings PUT / login / token-rotate 都是 destructive；出事没法回溯。

**实现**：`deploy/configure/admin_audit.jsonl`（gitignored，hot-write, fsync 不做）。每行 `{ts, ip, action, target, ok, detail}`。helper 在 `services/audit.py` 一处写入，被 admin.py / tasks.py cancel / 邮件 / 重启 token 共用。新端点 `GET /api/admin/audit?n=200` 倒序返回。Dashboard 加 "Recent activity" 卡片。

<a id="admin-3"></a>

#### A3 / Admin token UI 轮换

按钮 → 调 `POST /api/admin/rotate-token` → 后端 `secrets.token_hex(32)` 写文件 + 删旧 cookie + 弹 modal 一次性展示新 token（"复制到密码管理器"提示）。新登录页用新值。

<a id="admin-4"></a>

#### A4 / 兑现 `result_retention_days`

`scripts/admin/cleanup_old_results.sh`（或 python），删 `results/app/<id>/`、`results/app/<id>.zip`、`results/app/tasks/<id>.json` 中 `created_at` 超过 `config.RESULT_RETENTION_DAYS` 的。Dashboard 加 "Run cleanup now" 按钮 + `next eligible: N tasks` 计数；自动 cron 留作部署期决策（写到 README，不在代码里硬编 schedule）。

<a id="admin-5"></a>

#### A5 / Task 详情页 admin debug 段

[app/tasks/[id]/page.tsx](../apps/pmet_frontend/app/tasks/[id]/page.tsx) 在 admin 在场时多渲染一张卡片：raw task_meta JSON pretty-printed + stderr 尾 50 行（来自 `results/app/<id>/stderr.log` 若存在）+ executor 注入的环境变量字典。新端点 `GET /api/admin/task/<id>/debug` 守 `require_admin`。

<a id="admin-6"></a>

#### A6 / `/admin/health` 自检页

新端点 `GET /api/admin/health/check`，返回 `{smtp: ok/warn/fail, redis: ..., disk_free_gb: N, tasks_dir_writable: bool, worker_alive: bool}`。SMTP 测发件人 connect+EHLO+QUIT 不真发；redis ping；disk 用 `shutil.disk_usage`；worker 检查 ping celery task ttl。Dashboard 加 HealthPanel。

<a id="admin-7"></a>

#### A7 / 邮件发送审计

复用 A2 的 audit JSONL；mail.py `_send_email` 包一层 try，成功/失败各写一行。Dashboard 把 Activity 卡片再加 "Mail log" tab。

<a id="admin-8"></a>

#### A8 / 失败任务一键重跑

按钮在 task 详情页（admin 看到）。后端 `POST /api/admin/task/<id>/rerun` 读老 task_meta，硬深拷一份新 task_id（`rerun_<orig>`），原 upload 路径需要还在（如果 retention 清掉了 → 拒绝并提示）；给用户发邮件 "your task was retried by ops"。

<a id="admin-9"></a>

#### A9 / Admin task note / banner

task JSON 加 `admin_note: str | null`。`POST /api/admin/task/<id>/note` 守 admin。详情页 admin 模式下可编辑；普通用户模式下若存在则 banner 显示。

---

### Hardening backlog（已修批次的延伸）

#12 / #13 / #14 是修问题 5 / 7 / 8 时的收紧项。**pmet.online 上线后 #12 + #14 已落地**（共享同一个 session_token 机制），#13 仍是 backlog（39 k 行实战 OK，等真碰到百万行任务再做）。#15 / #16 / #17 / #18 / #19 是 2026-05-05 安全复查新增的问题；#15-#18 已修，#19 留作多 worker 部署前必修项。

<a id="issue-12"></a>

#### ~~问题 12：`/api/files/use-example` 无鉴权磁盘放大器~~ ✓ 已修（pmet.online 上线触发）

<del>

[files.py:152-191](../apps/pmet_backend/api/routes/files.py#L152-L191) 修 #8 时新加的端点。最初实现用 `shutil.copy2` 真复制，所以任何人 POST 一次就让服务器拷一份 116 MB demo FASTA 到新 session 目录。原 `/api/files/upload` 也无鉴权，但攻击者至少要自己出上传带宽；这里**服务器替他出带宽 + 出磁盘**——典型 disk-amplification DoS。
**触发模型**（历史 cp 实现）：1 POST = 服务器 `cp` 116 MB；100 POST/min = 11 GB/min 磁盘消耗。

**修法**：三层闸门 + 一个根本性优化——
1. [files.py:14-87](../apps/pmet_backend/api/routes/files.py#L14-L87) 新增 module-level `_SESSIONS` dict + `_SESSIONS_LOCK` + `_SESSION_TTL_SECONDS=3600`，配 `_validate_session(session_id, token)` 用 `hmac.compare_digest`。
2. [files.py:226-263](../apps/pmet_backend/api/routes/files.py#L226-L263) 新端点 `POST /api/files/issue-session`：返 `{session_id, session_token, expires_in}`；自带 sliding-window 每 IP rate limit（10/min）。
3. `/use-example` 强制带 `session_token`，错 token / token 过期 / 跨 session 全 401（缺字段由 FastAPI 返回 422）。
4. **根本优化（2026-05-05 修正）**：底层不再 `copy2`，也不再 `symlink`。demo 文件是只读服务器资产，直接返回 `data/...` 原始路径给任务元数据即可。这样磁盘增量为 0，也消除了 symlink 被同名上传写穿覆盖 `/app/data` 的风险。
5. [lib/api.ts:227-268](../apps/pmet_frontend/lib/api.ts#L227-L268) 加 `fileApi.issueSession()`；`useExample()` / `deleteUpload()` 接收 token 参数。
6. [submit/page.tsx](../apps/pmet_frontend/app/submit/page.tsx) mount 时 `fileApi.issueSession()`，token 存内存（不入 localStorage——重启浏览器就要换 session，token harvest 寿命有限）；`handleSubmit` 加 `if (!uploadSession)` guard 防 race。
7. [deploy/docker-compose.yml](../deploy/docker-compose.yml) 把 API / worker / watchdog 的 `/app/data` mount 改成 read-only (`:ro`)。

**验证**：
- T1 错 token call /use-example → **401**（缺少 `session_token` form field 时 FastAPI 先返回 422）
- T2 issue-session → 200 `{session_id, session_token: 64-hex, expires_in: 3600}`
- T3 真 token call /use-example → **200**，返回 `data/demos/intervals/indexing/motif.meme`
- T4 同 session 重复 → **200**，仍返回同一个 `data/...` path（无磁盘写入）
- T5 用 SID-A 的 token 操作 SID-B → **401**
- T6/T7 DELETE /upload 同样 token 闸门 → 401 / 200 各对
- **磁盘实测目标**：Use Example 不再触碰 `results/<sid>/upload/`，磁盘增量为 0；`data` mount 在容器内只读。
- 本次 2026-05-05 已由后端 unittest 锁定 direct data path / no upload symlink；compose `:ro` 需容器重建后生效。

</del>

<a id="issue-15"></a>

#### ~~问题 15：`use-example` symlink + writable `/app/data` 可写穿覆盖原始数据~~ ✓ 已修

<del>

**复现模型**（2026-05-05 代码审查）：旧方案把示例文件 symlink 到 `results/<sid>/upload/<name>`。如果用户随后上传同名文件，`destination.open("wb")` 会 follow symlink，把内容写到 symlink target，也就是 `/app/data/...` 原始 demo/reference 文件。compose 里 `/app/data` 当时是可写 bind mount，风险成立。

**修法**：
- `/use-example` 不再创建 symlink/copy，只返回 `data/...` 原始路径。
- 上传写入前会移除目标位置的历史遗留 symlink，并用 `O_NOFOLLOW` 兜底，防止旧 session 同名上传继续 follow link。
- 清除按钮遇到 `data/...` path 时只清前端状态，不调用 `DELETE /upload`。
- compose 三个后端相关容器的 `../data:/app/data` 全部改成 `../data:/app/data:ro`。

**残留**：生产机需 `docker compose up -d --force-recreate api worker liveness-watchdog` 或等下一次重建，让 `:ro` mount 真正生效。

</del>

<a id="issue-16"></a>

#### ~~问题 16：`POST /api/tasks` 未绑定 session_token，可伪造 task_id / 跨 session 路径~~ ✓ 已修

<del>

**复现模型**（2026-05-05 代码审查）：`/api/files/use-example` 和 `DELETE /upload` 已经要求 session token，但最终的 `POST /api/tasks` 仍信任客户端传来的 `task_id` 和 `genes_file/fasta_file/gff3_file/meme_file`。绕过前端直接 POST 时，攻击者可以尝试：
- 用已知/猜到的 `task_id` 覆盖旧 task metadata。
- 让自己的 task 读取别人 `results/<other>/upload/...` 下的输入文件。
- 把 task 输入指向任意 `data/...` 文件，而不是当前槽位允许的 app demo。

**修法**：
- 新增 `api/upload_sessions.py`，把 session store 从 `files.py` 抽成共享模块；`files.py` 和 `tasks.py` 共用同一份 token 校验。
- `TaskCreate` 增加 `session_token`；前端提交 task 时随 `task_id` 一起发送，但后端 `model_dump(exclude={"session_token"})`，不把 token 写入 task JSON。
- `POST /api/tasks` 现在要求：`task_id` 存在且符合 session id regex、`session_token` 匹配、`tasks/<task_id>.json` 不存在（否则 409）。
- 创建前逐项校验输入路径：用户上传文件必须 resolve 到 `RESULT_DIR/<task_id>/upload/`；app demo 必须是 `DEMO_FILES` 中同 slot 白名单路径；`premade_index` 必须在 `data/precomputed_indexes/` 下。
- 校验通过后 consume session，防止同一个 token 重复创建 task。

**验证**：
- 后端单测新增 `test_task_creation_security.py`，覆盖成功提交不落盘 token、坏 token 401、跨 session 上传路径 400、错误 slot demo path 400、重复 task id 409。
- `test_upload_routes.py + test_task_creation_security.py` 共 19 case 全 pass。

</del>

<a id="issue-13"></a>

#### 问题 13：`/api/results` 默认 sort 收集全部匹配行进内存 🟡 大文件风险

[results.py:80-134](../apps/pmet_backend/api/routes/results.py#L80-L134) 修 #7 时改成"先 filter+collect 后 sort+slice"。一个 39047 row 的 task 大概 ~10 MB Python 对象——OK；100 万 row → ~250 MB。`p_adj_max=1` + `sort=true` 默认的请求会把整个文件 + 所有行加载到内存。
**修法**：换成 `heapq.nsmallest(limit, generator, key=lambda r: r.p_adj_bh)`——内存恒定 `O(limit)`，I/O 仍是单次扫描。同时保留 `sort=false` 走原 streaming-pagination 路径供大数据全量分页用。

<a id="issue-19"></a>

#### 问题 19：session token store 在 module-level dict，多 worker 不共享 🟡 多 worker 部署阻塞

[upload_sessions.py:_SESSIONS](../apps/pmet_backend/api/upload_sessions.py) 是 module-level dict + Lock。当前 docker-compose 跑 `uvicorn --reload` 单进程，没问题。一旦改 `--workers N`（#11b 决策提了"上公网时手动改"），每个 worker 一份独立 dict——issue-session 命中 worker A 拿到 token，下次 use-example 路由到 worker B 立刻 401。
**修法（多 worker 上线前必修）**：
- 选项 A — **redis 共享**：stack 已经有 redis（celery broker），加 `redis-py` client，token + ttl 用 `SET ... EX ttl NX`；`consume_upload_session` 用 `GETDEL`（atomic validate-then-pop）。fakeredis 替单测的 in-mem 行为。~130 LOC。
- 选项 B — **stateless HMAC token**：`token = HMAC(SERVER_SECRET, session_id || expires_at)`，无 server-side state。`SERVER_SECRET` 从 deploy/configure 读。~40 LOC，但 `consume`（防重放）需要黑名单——又退回到 redis。
- A 更全面，B 更轻——方向看同期是否打算其他模块也用 redis（admin session、estimate cache 等）。

<a id="issue-14"></a>

#### ~~问题 14：DELETE /upload 仍依赖 `<session_id>` secrecy~~ ✓ 已修

<del>

修 #5 后已收紧到 `RESULT_DIR/<session_id>/upload/<filename>`。但任何拿到 `<session_id>`（48-bit 随机 hex）的人仍可未经鉴权地删除该 session 的 upload 文件。

**修法**：跟 #12 共享同一个 session_token 机制——`DELETE /upload` 通过 `X-PMET-Session-Token` header 接收 token，`validate_upload_session(parts[0], session_token)` 校验失败 401。前端 `fileApi.deleteUpload(path, sessionToken)` 同步加 header。
**公网部署后实际行为**：知道 path 的攻击者还需要同时知道**配套的 64-hex token**，而 token 只在原页面 mount 那一次返回（HTTP body 不入 localStorage、不进 cookie），跨浏览器/跨 tab 不可获取。

**验证**：
- 无 header → **401 invalid token**
- 旧 query 参数 `?session_token=...` → **401**（不再接受，避免 token 进 URL / access log）
- `X-PMET-Session-Token` header 真 token → **200 deleted**

**前端行为**：用户上传文件仍调用 token 化 DELETE；Use Example 的 `data/...` path 只清本地状态，不再走 DELETE。

</del>

<a id="issue-17"></a>

#### ~~问题 17：`/upload` 无 token 鉴权 + 无 size cap + gzip 解压无上限~~ ✓ 已修

<del>

**复现**（2026-05-05）：
- nginx `client_max_body_size 500M`，应用层零 size cap
- `_store_upload` 的 gzip 路径用 `shutil.copyfileobj(gzipped, buffer)` 流式解压**无累计上限**
- 实测：`dd if=/dev/zero bs=1024 count=102400 | gzip -9` → 100 KB 输入 / **100 MB 输出**（1024× 放大）。1 KB 全零 gzip 更夸张
- `/upload` 端点无任何 token 鉴权——匿名 IP 可直接 POST 任意 task_id 到 `temp_<ms>` 临时目录

**攻击模型**：
- 匿名 anon raw POST 500 MB → 1 个请求耗 500 MB 磁盘
- 匿名 anon gzip bomb 100 KB → 100+ MB 解压；1 个 fd 耗资源不对等
- 100 个并发匿名请求 → 50 GB / 几分钟内打满磁盘

**第一次 #17 修复的漏项**（2026-05-05 复审承认）：
- token 校验写在 FastAPI handler 体内，但 `UploadFile = File(...)` 会让 Starlette 先 parse multipart；无 token 大包在 401 前已经 spooled 到 `/tmp`。
- `/upload` 只 `validate_upload_session` 不 consume / quota；1 个合法 token 在 1 小时 TTL 内可无限次上传。
- gzip 路径只 cap 解压后大小，没有兑现 raw 200 MB cap。

**重修法**：
1. [files.py:upload_file](../apps/pmet_backend/api/routes/files.py) 改成 `Request` + `X-PMET-Session-Id` / `X-PMET-Session-Token` 双 header。服务端先校验 session id + token，成功后才 `await request.form()` 解析 multipart；表单里不再承载 `task_id`。
2. [files.py:_enforce_raw_upload_cap](../apps/pmet_backend/api/routes/files.py) 在保存前读取 `UploadFile.size` / spooled file seek 大小；gzip 和非 gzip 都先过 `_UPLOAD_MAX_BYTES = 200 MB` raw cap。
3. [files.py:_copy_capped](../apps/pmet_backend/api/routes/files.py) 继续替代 `shutil.copyfileobj`，对 gzip 解压输出执行 `_DECOMPRESSED_MAX_BYTES = 500 MB` cap，超限删除 partial dest。
4. [upload_sessions.py](../apps/pmet_backend/api/upload_sessions.py) 给每个 session 加 `uploaded_files` / `uploaded_bytes`，默认 `8 files / 1 GiB`。每次成功落盘后原子扣 quota，超限立刻删除刚写入文件并 413；用户清除上传文件时 best-effort 退回 quota。
5. 前端 [lib/api.ts:fileApi.upload](../apps/pmet_frontend/lib/api.ts) 发 `X-PMET-Session-Id` + `X-PMET-Session-Token` header，不再把 task id 放 multipart form；未使用的 `uploadMultiple` client 和后端 `/upload-multiple` endpoint 删除，避免契约漂移和多余攻击面。
6. [submit/page.tsx](../apps/pmet_frontend/app/submit/page.tsx) 普通拖拽上传也 guard `uploadSession`，慢网下给 `session_pending` 明确提示，而不是空 token 401。

**验证**：
- 无 `X-PMET-Session-Id` / 无 token / 错 token / 跨 session token → **400/401**；单测 patch `_parse_upload_form` 断言缺 session header / token 时不会解析 multipart。
- gzip raw body > cap → **413 size cap**；gzip 解压输出 > cap → **413 decompressed-size cap**。
- 单 session 超过文件数 / 字节 quota → **413 quota**，刚写入的文件被 unlink。
- 单测不再真实分配 200/500 MB；用 patch 小 cap 测同一逻辑，避免 CI OOM。后端目标单测 28/28 pass。

</del>

**Size policy revision**（2026-05-05 二次调整）：原 cap（200 MB raw / 500 MB 解压 / 1 GB session）实测对中型植物基因组（拟南芥、水稻）够用，但拦住玉米级（fasta.gz ~700 MB / 解压 ~2.5 GB）。考虑到 PMET 公网定位是面向植物 community 而非小麦/人类规模数据，cap 同步上调：

- [files.py](../apps/pmet_backend/api/routes/files.py)：`_UPLOAD_MAX_BYTES = 1 GB`、`_DECOMPRESSED_MAX_BYTES = 5 GB`
- [upload_sessions.py](../apps/pmet_backend/api/upload_sessions.py)：`SESSION_UPLOAD_MAX_BYTES = 5 GB`（文件数 cap 仍 8）
- [deploy/nginx/nginx.conf](../deploy/nginx/nginx.conf)：`client_max_body_size 1G`，与 backend raw cap 对齐——超过的请求在 edge 直接 413，不浪费 spool I/O
- [submit/page.tsx](../apps/pmet_frontend/app/submit/page.tsx) + [translations.ts](../apps/pmet_frontend/lib/translations.ts)：上传卡片下加一行限额说明（zh/en），明示"小麦/人类等更大基因组用预计算物种或线下 CLI"

curl 验证（2026-05-05）：800 MB raw → 200，1.1 GB raw → nginx 413（不到 app），5.2 GB 解压 gzip 炸弹 → app 413 with "5 GB decompressed-size cap"。MCP browser 真实流程在 zh/en 都看到限额提示。后端单测 23/23 pass（cap-agnostic via `patch()`）。

DoS 表面没有显著扩大：单 session 仍封顶 5 GB / 8 文件，nginx 真实 IP 限速保持 10r/m。最坏情况 1 个合法 session 占 5 GB 磁盘 + 8 个 fd——和原来 1 GB 相比，只是 5× 而非数量级变化。

**Per-slot caps**（2026-05-05 三次调整）：原本所有 file_type 共用同一 1 GB cap，对基因列表 / motif 数据库（注定只是 KB–MB 级别的 cluster→ID tab 表 / .meme 文件）来说太松——粗心或恶意上传几百 MB 的 .txt 是合法的。改成 per-`file_type` lookup：

- [files.py](../apps/pmet_backend/api/routes/files.py) `_RAW_MAX_BYTES_BY_TYPE` dict：`genes / meme = 2 MB`、`fasta / gff3 = 1 GB`。`_enforce_raw_upload_cap` 和 `_store_upload` 都按 `file_type` 取对应 cap。decompressed cap 仍 5 GB，但 gzip 路径只对 `fasta / gff3` 开放（`GZIP_ENABLED_FILE_TYPES`），所以 genes/meme 永远走 raw。
- [FileUpload.tsx](../apps/pmet_frontend/components/FileUpload.tsx) 加 `sizeLimitText` prop，渲染在"支持格式"行下方——caller 决定文案。
- [submit/page.tsx](../apps/pmet_frontend/app/submit/page.tsx) 每个 slot 传具体 limit 文案；顶部 hint 改成精确说明（"FASTA/GFF3 上限 1 GB / 5 GB；基因列表与 motif 数据库 2 MB"）。
- 单测 [test_upload_routes.py](../tests/unit/test_upload_routes.py) 加 `test_upload_rejects_oversize_genes_small_cap` / `_meme_small_cap`，用 `patch.dict(_RAW_MAX_BYTES_BY_TYPE, {...})` 验证 per-type lookup 真的生效。

curl 验证：3 MB genes/meme → 413 "2 MB size cap"；5 MB FASTA → 200（共用 1 GB cap）；1 KB genes → 200。MCP browser zh/en 双语下，4 个 slot 各自显示对应 limit（"≤ 1 GB 原始 / gzip 解压 ≤ 5 GB" 或 "≤ 2 MB"）。25/25 单测 pass。

<a id="issue-18"></a>

#### ~~问题 18：rate limit 在 app 进程内 + 用 `request.client.host` 取 IP~~ ✓ 已修

<del>

**两条问题叠加**（2026-05-05 review）：
1. `_RATE_BUCKETS` 是 module-level dict——单进程 OK，但 `--workers N` 后每个 worker 一份，rate limit 实际放大 N 倍。
2. `request.client.host` 在 nginx 反代后是 nginx 容器内网 IP——所有用户共享一个 rate-limit 桶。**这是 in-prod active bug**：一个用户做 10 次 issue-session 把所有人锁 1 分钟。

**修法**：搬到 nginx 解决两个问题——
- [deploy/nginx/nginx.conf](../deploy/nginx/nginx.conf) 加 `limit_req_zone $binary_remote_addr zone=issue_session:10m rate=10r/m;` 用真实 client TCP 源 IP（不靠 XFF），10 MiB zone 跟 ~160k IP，速率跟旧 in-app 一致。
- 新 `location = /api/files/issue-session` 块带 `limit_req zone=issue_session burst=2 nodelay;`——burst 2 吸收"页面 mount 双触"等合法 burst，nodelay 即时拒绝而不是 queue。
- 用 `limit_req_status 429`（默认 503 是 server fault，429 表"你太快"，跟旧 in-app 一致）。
- 后端 [files.py](../apps/pmet_backend/api/routes/files.py) 删 `check_issue_rate_limit` / `_RATE_BUCKETS` / `_RATE_LOCK` / `_ISSUE_RATE_LIMIT` / `_ISSUE_RATE_WINDOW_SECONDS`，`issue_session()` 不再读 `request.client.host`。
- 测试 `setUp` 删 `_RATE_BUCKETS.clear()`（TestClient 不过 nginx，不会撞 limit）。

**curl 验证**（2026-05-05）：
- 13 次 issue-session burst：第 1-3 次 200（rate=10r/m + burst=2 = 即时 3 个），4-13 次 **429** ✓
- 60 秒后 counter 自动恢复 ✓
- 同一时间窗内 `/use-example` × 5 全部 200（不同 location，不受影响）✓

**MCP browser**：`/submit` 页 mount 时 issue-session 1 次 200，**不会撞 limit**——burst 2 给真实用户的双触、StrictMode 等留足缓冲。

**多 worker 一致性**：rate limit 现在跟 worker 数无关——nginx 是单点决策。如果未来上 multi-worker，token store（`_SESSIONS`）仍是 in-process，那条留作 #19 backlog（搬 redis 或 stateless 签名 token）。

</del>

---

## 其它 backlog

### partial_result_link：GB 级文件下载体验

短期 `/api/tasks/<id>/partial-result` 直链对常规任务（motif_output 在 KB-MB 级）够用；当 random_genes_topN 这类多 cluster + 大 motif 库时，文件能涨到 **~1 GB**。直接 `<a href>` 在浏览器里：

- Chrome 默认认 `text/tab-separated-values` 当文件下载（OK），但 1 GB 流式下载耗时几分钟，过程中没有进度反馈
- 如果 nginx `proxy_read_timeout` 走了 60s 默认值，长流可能被切断（需要核对 `deploy/nginx/nginx.conf`）
- 浏览器 OOM 风险：某些版本会试图 buffer 整个响应

**接下来要做的几件事（按价值降序）**：

1. ~~**UI 标出文件大小** —— 后端在 `partial_result_link` 旁加 `partial_result_size_bytes` 字段，前端把"Download partial result（~993 MB）"这样写出来，用户知情同意~~ ✓ 已落地：API 加 `partial_result_size_bytes`，前端 [page.tsx](../apps/pmet_frontend/app/tasks/[id]/page.tsx) 用 `formatBytes` helper 渲染 `Download partial result (993 MB)`；单测 [test_partial_result_link.py](../tests/unit/test_partial_result_link.py) 扩到 size 字段全状态分支
2. **按需 gzip** —— `Content-Encoding: gzip` 流式压缩，~1 GB 的 TSV 通常压到 ~50-100 MB（重复字段名 + adj.p 重复值压得很好）。**暂缓**——先让 (1) 收集生产任务真实文件大小分布数据，再判断 gzip CPU 开销值不值得
3. **预览/截断端点** —— `/partial-result?head=10000` 只返回前 N 行，给"看一眼能不能用"的场景，配上"完整 N MB 在这里"的二级按钮。**暂不做**——`motif_output.txt` 是按 motif1/motif2 字典序排，不是按 p-value，head N 给的是字母序前 N 个 pair 而非最显著的，没价值
4. ~~**核对 nginx timeout** —— 如果当前默认 60 s，对 1 GB 链接太短，至少调到 600 s 或改用 `X-Accel-Redirect` 让 nginx 直发不经 uvicorn~~ ✓ 已落地：[deploy/nginx/nginx.conf](../deploy/nginx/nginx.conf) `proxy_read_timeout 300 → 600s`；partial-result endpoint 加 `X-Accel-Buffering: no` 让 nginx 直 stream 不 buffer 整个响应（对 buffering 风险这才是关键修，timeout 是 belt-and-suspenders）

### Liveness watchdog：长阶段内更频繁 emit progress

watchdog 容器已落地（杀僵任务），但阈值偏保守（900 s），原因是 `scripts/lib/progress.sh` 只在阶段边界（`indexing → heterotypic → heatmaps`）打点。CIS-BP2 大库一次 pairing 在两个 emit 之间就要 ~10 分钟。

**接下来**：让内层循环（每 N 个 motif、每 N% pair test、每张 heatmap 前）push 心跳。完成后阈值可降到 300 s 不会误杀。

触点：`core/indexing/fused_fimo/src/main.cpp`、`core/pairing/parallel/src/...`、`scripts/plotting/heatmaps.py`、`scripts/lib/progress.sh`（加 `bump_progress` helper 仅更 `updated_at`）。

### Worker concurrency 弹性化

`worker_concurrency=2` 通过 compose 的 `PMET_WORKERS=2` 写死。16 核机器闲置；2 核机器两个 CIS-BP2 就饱和。改：

```python
worker_concurrency = max(1, multiprocessing.cpu_count() // 2)
```

或暴露成 Makefile knob：`make up CONCURRENCY=4`。

### 仓库小整理

- ~~`data/configure/` 语义上属于部署期配置 → 该挪到 `deploy/configure/`（实际引用 ~30 处：backend/frontend/README/docs），等当前手头工作收尾后做~~ ✓ 已挪。`config.py` 通过 `CONFIGURE_DIR` 字段读取（host 默认 `deploy/configure/`，container 走 `PMET_CONFIGURE_DIR=/app/deploy/configure` env override + 单独 mount）。docstring/comment/translations 一并改
- ~~`core/indexing/{c,cpp}/scripts/{run,run_interval,debug_run}.sh` 写到 `$PROJECT_DIR/result/`（引擎本地），未集成到 monorepo `results/` —— 要么集成、要么文档说明这些是 throwaway dev-only~~ ✓ 已搬到 `core/legacy/indexing_{c,cpp}/scripts/`，按 legacy 命名空间约定即 throwaway dev-only
- ~~`scripts/setup/fetch_data.sh` 和 `scripts/setup/fetch_reference.sh` 在 TAIR10 拉取部分有重复。今天可接受（不同调用语境），但 `fetch_data.sh` 可以调用 `fetch_reference.sh` 处理 TAIR10 部分~~ ✓ `fetch_data.sh` TAIR10 部分已委托给 `fetch_reference.sh`（[scripts/setup/fetch_data.sh:30-31](../scripts/setup/fetch_data.sh#L30-L31)）
