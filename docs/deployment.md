# Deployment guide — deep dive

**[English](#en) · [汉文](#cn)**

A companion to [main README](../README.md) for the parts that don't fit there: SSL, horizontal worker scaling, backup, health checks, and recipes for the most common operational issues. **Read main README first** for the basic bring-up — that covers prerequisites, ports, the `make up` lifecycle, bind mounts, and admin auth.

---

<a id="en"></a>

## Contents

| | |
|---|---|
| [1. Stack at a glance](#en-1) | [5. SSL / TLS in front of nginx](#en-5) |
| [2. Health checks](#en-2) | [6. Backups](#en-6) |
| [3. Logs (filtered by service)](#en-3) | [7. Maintenance](#en-7) |
| [4. Scaling workers](#en-4) | [8. Operational troubleshooting](#en-8) |

<a id="en-1"></a>

## 1. Stack at a glance

```
                browser :5960
                     │
                ┌────▼────┐
                │  nginx  │  reverse proxy
                └────┬────┘
        ┌───────────┼───────────────┐
        │           │               │
   ┌────▼───┐  ┌────▼─────┐    ┌────▼────┐
   │frontend│  │   api    │    │  redis  │
   │ Next.js│  │ FastAPI  │    │ broker+ │
   │  :3000 │  │  :8000   │    │ backend │
   └────────┘  └────┬─────┘    │  :6379  │
                    │          └────┬────┘
                    │               │
              ┌─────▼─────┐    ┌────▼─────────────┐
              │  worker   │    │liveness-watchdog │
              │  Celery   │    │ kills idle tasks │
              │  + binar. │    │       > 15 min   │
              └───────────┘    └──────────────────┘
```

Six services. Only `nginx` is published to the host (`5960`). The others are reachable only on the docker network. Build and lifecycle commands are targets of the top-level [`Makefile`](../Makefile) (`make help`).

## Server deployment from prebuilt images

The images workflow in CI builds `ghcr.io/duocang/pmet-{backend,frontend,nginx}` for pushes to `main`. The server never compiles anything.

First switch from the source-built stack, from the repo root, at a time when no task is running (the development stack mounts the source tree, so pulling already changes running code):

```bash
git status --short                          # look for local edits, especially under deploy/configure/
git rev-parse HEAD                          # note this SHA, you need it to switch back
cp -a deploy/configure ../pmet-configure.bak  # contains secrets, keep it private
docker compose version                      # must be Compose v2
docker compose up --help | grep wait-timeout  # must print the --wait-timeout option
docker login ghcr.io -u <github-user>       # GitHub token with read:packages
git pull --ff-only
make deploy
```

`git pull --ff-only` must come before the first `make deploy`: the Makefile in an old checkout has no `deploy` target, and because a `deploy/` directory exists, `make deploy` only prints "Nothing to be done" and exits 0.

If the switch fails, go back to the old stack (run `git checkout main` before the next attempt):

```bash
git checkout <previous-SHA> && make up
```

Every update after that, from the repo root:

```bash
make deploy
```

Roll back or pin a version (the checkout is left where it is):

```bash
PMET_TAG=<full-commit-sha> make deploy
```

Only a commit SHA whose images workflow run succeeded on `main` has images. When several pushes follow each other quickly, the commits in between may have none.

`make deploy` refuses to restart while a task is running (`FORCE=1` overrides). `data/`, `deploy/configure/` and `results/app/` stay on the host. `make up` remains the development stack.

**The other operations sections in this document are written for the development stack.** `cd deploy && docker compose ...` and `make up` / `make rebuild*` / `make restart-*` apply only there; on the production server, commands that create or rebuild containers silently replace the production stack with the development one. On the production server, update with `make deploy`, and for everything else run from the repo root:

```bash
docker compose -f deploy/compose.prod.yml ps
docker compose -f deploy/compose.prod.yml logs --tail=200 worker
docker compose -f deploy/compose.prod.yml restart worker
docker compose -f deploy/compose.prod.yml exec worker bash
```

The nginx config is baked into the image: to change it, commit the change, let CI build it, then `make deploy`.

Old images pile up on the server. To remove unused images created more than 30 days ago:

```bash
docker image prune -a --filter "until=720h"
```

This affects every unused image on the host and empties the local rollback cache; PMET images can be pulled from GHCR again.

<a id="en-2"></a>

## 2. Health checks

```bash
# Test the full nginx → API round-trip (the path users actually take).
curl -sf http://localhost:5960/api/health && echo OK

# All the rest run from deploy/ to use docker compose exec.
cd deploy

# Redis liveness — should print PONG.
docker compose exec redis redis-cli ping

# API liveness from inside the docker network.
docker compose exec api curl -sf http://localhost:8000/health && echo OK

# Frontend liveness (just checks the dev/prod server returns the home page).
docker compose exec frontend curl -sf http://localhost:3000 >/dev/null && echo OK
```

**Needs** — `make up` already done; `docker compose` plugin (not standalone `docker-compose`) on `$PATH`.

**Produces** — exit 0 if the service responds. The api `/health` returns a tiny JSON sanity blob; the frontend just returns the home page.

**How to read it** — any non-zero exit → that service either isn't up (`make ps` should show one container missing) or is wedged. Tail its log (§3) for the actual error.

<a id="en-3"></a>

## 3. Logs (filtered by service)

```bash
cd deploy

# Tail all services live (Ctrl-C to detach).
docker compose logs -f

# Same but only api + worker.
docker compose logs -f api worker

# Last 200 lines from worker, then exit.
docker compose logs --tail=200 worker

# Last 10 minutes from nginx, then exit.
docker compose logs --since=10m nginx
```

Common patterns to grep for:

| What you saw | What to grep |
|---|---|
| Task stuck in "running" | `docker compose logs liveness-watchdog \| grep <task_id>` |
| Worker SIGKILL'd by OOM | `docker compose logs worker \| grep -i 'killed\|oom'` |
| 5xx from the UI | `docker compose logs api \| grep -E ' 5[0-9]{2} '` |
| Email send failure | `docker compose logs worker \| grep -i 'smtp\|sendmail'` |

<a id="en-4"></a>

## 4. Scaling workers

Two knobs:

```bash
# Knob A — raise per-worker concurrency (single container, more parallel
# tasks). Default is 2.
PMET_WORKERS=4 make up

# Knob B — horizontal scale (N worker containers, each its own process tree).
cd deploy && docker compose up -d --scale worker=3
```

**Needs** — enough host CPU and RAM to not thrash. PMET tasks are CPU-heavy during pairing (motif × motif inner loop), I/O-heavy during indexing (FIMO + small-file write).

**Produces** — multiple worker containers; tasks fan out across them via the redis broker. `make ps` shows them as `worker_1`, `worker_2`, etc.

**How to read it** — knob A is simpler and usually enough; reach for knob B only if you're hitting CPU but Celery's per-worker concurrency is already saturated. With multiple worker containers, the `liveness-watchdog` still kills stale tasks regardless of which container they're on (it shares the worker's PID namespace via `pid: service:worker`, so for multi-container scaling you may want to run one watchdog per worker — currently the watchdog only sees the first worker's tree).

<a id="en-5"></a>

## 5. SSL / TLS in front of nginx

The default `make up` exposes `5960` over plain HTTP. For a public deploy:

> The steps below are for the development stack. On the production server the nginx config is baked into the image and ports and mounts live in `deploy/compose.prod.yml`: commit the changes, let CI build them, then `make deploy` ([production commands](#server-deployment-from-prebuilt-images)).

1. Get certificates (Let's Encrypt via certbot is easiest). Place `cert.pem` and `key.pem` somewhere docker can mount, e.g. `deploy/nginx/ssl/`.
2. Edit [`deploy/nginx/nginx.conf`](../deploy/nginx/) to add an HTTPS `server { listen 443 ssl; ... }` block alongside (or replacing) the HTTP one.
3. Update `deploy/docker-compose.yml`'s nginx service to publish 443 (and optionally 80 for redirect) and to mount the SSL dir.
4. `make restart-nginx` (no rebuild needed; the nginx config is bind-mounted).

Verify: `curl -vfsSL https://your.domain.example/api/health`. If you serve HTTP on 80 only for the certbot ACME challenge, be sure the `/.well-known/acme-challenge/` location stays plain HTTP.

<a id="en-6"></a>

## 6. Backups

Three things matter for disaster recovery:

```bash
# 1. Per-task results (the user-facing artifacts)
tar -czf pmet_results_$(date +%Y%m%d).tar.gz results/app/

# 2. Backend SQLite metadata (task records, statuses)
cp apps/pmet_backend/pmet.db pmet_db_$(date +%Y%m%d).db

# 3. Configure dir (admin token, email creds, etc. — be careful with this one)
tar -czf pmet_config_$(date +%Y%m%d).tar.gz deploy/configure/
```

`results/app/` and `apps/pmet_backend/pmet.db` are bind-mounted from the host, so backing up the host paths is sufficient — no need to `docker compose exec` into anything. The `deploy/configure/` tarball contains secrets; store it encrypted.

Restore is the reverse: stop the stack (`make down`), untar / cp back, `make up`.

<a id="en-7"></a>

## 7. Maintenance

> On the production server, do not run `cd deploy && docker compose pull && docker compose up -d`; update with `make deploy` ([production commands](#server-deployment-from-prebuilt-images)).

```bash
# Pull image updates and restart
cd deploy && docker compose pull && docker compose up -d

# Trim old per-task results (older than 7 days)
find results/app/ -mindepth 1 -maxdepth 1 -type d -mtime +7 -exec rm -rf {} \;

# Disk usage at a glance
du -sh results/app/ data/precomputed_indexes/

# Wipe everything (careful — destroys task history)
make destroy
```

Periodic tasks worth scripting via cron or your scheduler:

- Trim old results (above) — daily.
- Prune unused docker images and volumes — weekly: `docker system prune -f`.
- Snapshot SQLite + configure dir — daily; keep last N.

<a id="en-8"></a>

## 8. Operational troubleshooting

For first-run / "does it work at all" issues see [main README §10](../README.md#en-10). The list here is for "it was working and now it isn't":

### Worker stops processing tasks

```bash
cd deploy && docker compose logs worker | tail -50
```

Most common: an OOM kill (one task ran the host out of RAM, took the worker with it). Restart and lower `PMET_WORKERS` or scale horizontally instead. Less common: redis lost connection — `docker compose logs redis` for the cause.

```bash
make restart-worker
```

### File upload fails with "413 Request Entity Too Large"

nginx limit. Edit [`deploy/nginx/nginx.conf`](../deploy/nginx/), bump `client_max_body_size`, then `make restart-nginx`.

### Email not sending

```bash
# Eyeball the credentials file: it must be exactly 5 lines, no leading/trailing whitespace.
cat deploy/configure/email_credential.txt

# Move into deploy/ so docker compose can find compose.yml.
cd deploy

# Test the SMTP path from inside the worker container — same network the
# worker uses, so any host firewall / DNS shenanigans show up here.
docker compose exec worker python -c "
import smtplib
s = smtplib.SMTP('smtp.gmail.com', 587)
s.starttls()
s.login('your_email@gmail.com', 'your_app_password')
print('OK')
"
```

For Gmail, you need an **app password**, not your account password.

### Stack rebuilds slowly

`make rebuild` from the repo root rebuilds everything. To rebuild only the changed piece:

```bash
cd deploy

# Rebuild ONLY the frontend image — pick this if you only edited
# anything under apps/pmet_frontend/.
make rebuild-frontend

# Rebuild ONLY the backend image — pick this if you only edited
# Dockerfile or requirements.txt.
make rebuild-backend

# No rebuild, just restart the worker — pick this if you only edited
# Python under apps/pmet_backend/worker/ (bind-mounted into the image).
make restart-worker
```

The frontend image is the slow one (full Next.js build). Backend code changes don't require a rebuild — only Dockerfile/requirements changes do.

---

<a id="cn"></a>

## 目录

| | |
|---|---|
| [1. 栈结构一览](#cn-1) | [5. nginx 前面挂 SSL/TLS](#cn-5) |
| [2. 健康检查](#cn-2) | [6. 备份](#cn-6) |
| [3. 日志（按服务过滤）](#cn-3) | [7. 维护](#cn-7) |
| [4. worker 扩容](#cn-4) | [8. 运行期排错](#cn-8) |

<a id="cn-1"></a>

## 1. 栈结构一览

```
                浏览器 :5960
                     │
                ┌────▼────┐
                │  nginx  │  反向代理
                └────┬────┘
        ┌───────────┼───────────────┐
        │           │               │
   ┌────▼───┐  ┌────▼─────┐    ┌────▼────┐
   │frontend│  │   api    │    │  redis  │
   │ Next.js│  │ FastAPI  │    │ broker+ │
   │  :3000 │  │  :8000   │    │ backend │
   └────────┘  └────┬─────┘    │  :6379  │
                    │          └────┬────┘
                    │               │
              ┌─────▼─────┐    ┌────▼──────────────┐
              │  worker   │    │liveness-watchdog  │
              │  Celery   │    │ 杀掉 > 15 min 闲置 │
              │  + 二进制 │    │      的任务        │
              └───────────┘    └───────────────────┘
```

6 个服务。只有 `nginx` 暴露给 host（`5960`）。其它仅在 docker 网络内可达。构建和生命周期命令是顶层 [`Makefile`](../Makefile) 的目标（`make help`）。

## 用预构建镜像部署服务器

CI 的 images workflow 在推送到 `main` 时构建 `ghcr.io/duocang/pmet-{backend,frontend,nginx}`，服务器不做任何编译。

从源码构建栈首次切换时，在仓库根目录执行，并选在没有任务运行的时候（开发栈挂载了源码目录，pull 本身就会改变正在运行的代码）：

```bash
git status --short                          # 检查本地改动，尤其是 deploy/configure/ 下的
git rev-parse HEAD                          # 记下这个 SHA，切回旧栈时要用
cp -a deploy/configure ../pmet-configure.bak  # 含密钥，注意保密
docker compose version                      # 必须是 Compose v2
docker compose up --help | grep wait-timeout  # 必须能打印出 --wait-timeout 选项
docker login ghcr.io -u <github-user>       # 带 read:packages 权限的 GitHub token
git pull --ff-only
make deploy
```

首次 `make deploy` 之前必须先 `git pull --ff-only`：旧 checkout 的 Makefile 没有 `deploy` target，而仓库里存在 `deploy/` 目录，`make deploy` 只会显示 "Nothing to be done" 并返回 0。

切换失败时切回旧栈（下次再尝试前先 `git checkout main`）：

```bash
git checkout <之前的 SHA> && make up
```

此后每次更新，在仓库根目录执行：

```bash
make deploy
```

回滚或锁定版本（checkout 保持原位）：

```bash
PMET_TAG=<完整 commit SHA> make deploy
```

只有 images workflow 在 `main` 上成功运行过的 commit SHA 才有镜像。连续快速 push 时，中间的提交可能没有镜像。

有任务在运行时 `make deploy` 会拒绝重启（`FORCE=1` 可覆盖）。`data/`、`deploy/configure/`、`results/app/` 保留在宿主机。`make up` 仍然用于开发。

**本文档其余运维章节是按开发栈写的。** `cd deploy && docker compose ...` 以及 `make up` / `make rebuild*` / `make restart-*` 只适用于开发栈；在生产服务器上，会创建或重建容器的命令会把生产栈静默换回开发栈。生产服务器上用 `make deploy` 更新，其他操作在仓库根目录执行：

```bash
docker compose -f deploy/compose.prod.yml ps
docker compose -f deploy/compose.prod.yml logs --tail=200 worker
docker compose -f deploy/compose.prod.yml restart worker
docker compose -f deploy/compose.prod.yml exec worker bash
```

nginx 配置已打进镜像：修改配置要先提交，等 CI 构建完成后再 `make deploy`。

服务器上的旧镜像会不断累积。删除创建时间超过 30 天且未被使用的镜像：

```bash
docker image prune -a --filter "until=720h"
```

该命令作用于宿主机上所有未使用的镜像，并会清掉本地回滚缓存；PMET 镜像可以从 GHCR 重新拉取。

<a id="cn-2"></a>

## 2. 健康检查

```bash
# 测完整的 nginx → API 回路（用户实际走的路径）。
curl -sf http://localhost:5960/api/health && echo OK

# 剩下的从 deploy/ 跑，因为要 docker compose exec。
cd deploy

# Redis 存活 —— 应该打 PONG。
docker compose exec redis redis-cli ping

# 从 docker 网络内部测 API 存活。
docker compose exec api curl -sf http://localhost:8000/health && echo OK

# 前端存活（仅检查 dev/prod 服务返回首页）。
docker compose exec frontend curl -sf http://localhost:3000 >/dev/null && echo OK
```

**需要** —— `make up` 已经跑过；`$PATH` 上有 `docker compose` 插件（不是独立的 `docker-compose`）。

**产出** —— 服务有响应 exit 0。api `/health` 返回小段 JSON；frontend 直接给首页。

**怎么解读** —— 任何非 0 退出 → 该服务要么没起（`make ps` 应该看到少一个容器），要么卡死。看 §3 该服务的日志找真正错误。

<a id="cn-3"></a>

## 3. 日志（按服务过滤）

```bash
cd deploy

# 实时跟所有服务的日志（Ctrl-C 退出）。
docker compose logs -f

# 同样但只跟 api + worker。
docker compose logs -f api worker

# worker 末 200 行，然后退出。
docker compose logs --tail=200 worker

# nginx 最近 10 分钟，然后退出。
docker compose logs --since=10m nginx
```

常见 grep 模式：

| 你看到的 | grep 什么 |
|---|---|
| 任务卡在 running | `docker compose logs liveness-watchdog \| grep <task_id>` |
| worker 被 OOM SIGKILL | `docker compose logs worker \| grep -i 'killed\|oom'` |
| UI 报 5xx | `docker compose logs api \| grep -E ' 5[0-9]{2} '` |
| 邮件发不出 | `docker compose logs worker \| grep -i 'smtp\|sendmail'` |

<a id="cn-4"></a>

## 4. worker 扩容

两个旋钮：

```bash
# 旋钮 A —— 提高单 worker 的并发（一个容器，更多并行任务）。默认 2。
PMET_WORKERS=4 make up

# 旋钮 B —— 横向扩（N 个 worker 容器，每个一个独立进程树）。
cd deploy && docker compose up -d --scale worker=3
```

**需要** —— host 有足够 CPU 和 RAM 不打架。PMET 任务在 pairing 时 CPU 重（motif × motif 内循环），indexing 时 I/O 重（FIMO + 小文件写）。

**产出** —— 多个 worker 容器；任务通过 redis broker 在它们之间分发。`make ps` 看到 `worker_1`、`worker_2` 等。

**怎么解读** —— 旋钮 A 更简单，通常够用；CPU 已经打满 + Celery 单 worker 并发也满了，再考虑 B。多容器场景下 `liveness-watchdog` 仍然杀僵死任务（它通过 `pid: service:worker` 共享 worker 的 PID namespace），但目前只看得到第一个 worker 的进程树 —— 多容器扩容时可能要每个 worker 一个 watchdog。

<a id="cn-5"></a>

## 5. nginx 前面挂 SSL/TLS

默认 `make up` 在 `5960` 上裸 HTTP 暴露。公网部署时：

> 以下步骤针对开发栈。生产服务器上 nginx 配置已打进镜像，端口和挂载定义在 `deploy/compose.prod.yml`：提交改动，等 CI 构建完成后再 `make deploy`（[生产命令](#用预构建镜像部署服务器)）。

1. 拿证书（Let's Encrypt + certbot 最容易）。把 `cert.pem` 和 `key.pem` 放到 docker 能 mount 的地方，比如 `deploy/nginx/ssl/`。
2. 编辑 [`deploy/nginx/nginx.conf`](../deploy/nginx/) 加一个 HTTPS `server { listen 443 ssl; ... }` 块，与 HTTP 并存或替换。
3. 改 `deploy/docker-compose.yml` 的 nginx 服务，发布 443（可选发布 80 做跳转），mount SSL 目录。
4. `make restart-nginx`（不用 rebuild；nginx config 是 bind-mount）。

验证：`curl -vfsSL https://your.domain.example/api/health`。如果你只在 80 上跑 certbot ACME challenge，记得 `/.well-known/acme-challenge/` 这个 location 要保留 plain HTTP。

<a id="cn-6"></a>

## 6. 备份

灾恢三件事：

```bash
# 1. per-task 结果（用户面 artifact）
tar -czf pmet_results_$(date +%Y%m%d).tar.gz results/app/

# 2. 后端 SQLite 元数据（任务记录、状态）
cp apps/pmet_backend/pmet.db pmet_db_$(date +%Y%m%d).db

# 3. configure 目录（admin token、email 凭据等 —— 这个要小心）
tar -czf pmet_config_$(date +%Y%m%d).tar.gz deploy/configure/
```

`results/app/` 和 `apps/pmet_backend/pmet.db` 都是从 host bind-mount 进去的，所以备份 host 路径就够了，不用 `docker compose exec`。`deploy/configure/` tarball 含密钥；加密存。

恢复反过来：停栈（`make down`）、untar / cp 回去、`make up`。

<a id="cn-7"></a>

## 7. 维护

> 生产服务器上不要执行 `cd deploy && docker compose pull && docker compose up -d`；用 `make deploy` 更新（[生产命令](#用预构建镜像部署服务器)）。

```bash
# 拉镜像更新并重启
cd deploy && docker compose pull && docker compose up -d

# 清旧 per-task 结果（7 天前的）
find results/app/ -mindepth 1 -maxdepth 1 -type d -mtime +7 -exec rm -rf {} \;

# 看磁盘占用
du -sh results/app/ data/precomputed_indexes/

# 全清（小心 —— 会清掉任务历史）
make destroy
```

值得用 cron 或调度器跑的周期任务：

- 清旧结果（上面）—— 每天。
- prune 没用的 docker 镜像和 volume —— 每周：`docker system prune -f`。
- SQLite + configure 目录快照 —— 每天，留最近 N 份。

<a id="cn-8"></a>

## 8. 运行期排错

首跑 / "到底能不能用" 类问题看 [主 README §10](../README.md#cn-10)。这里列的是"原本能跑、现在不能"：

### Worker 不再处理任务

```bash
cd deploy && docker compose logs worker | tail -50
```

最常见：OOM kill（某个任务把 host 内存吃光，把 worker 也带挂）。重启后调低 `PMET_WORKERS` 或改成横向扩。次常见：redis 掉连接 —— `docker compose logs redis` 找原因。

```bash
make restart-worker
```

### 文件上传报 "413 Request Entity Too Large"

nginx 限制。编辑 [`deploy/nginx/nginx.conf`](../deploy/nginx/) 调大 `client_max_body_size`，`make restart-nginx`。

### 邮件发不出

```bash
# 看一眼凭据文件：必须正好 5 行，前后无空白。
cat deploy/configure/email_credential.txt

# 进 deploy/ 让 docker compose 找得到 compose.yml。
cd deploy

# 从 worker 容器内部测 SMTP 路径 —— 跟 worker 同一份网络，
# host 防火墙 / DNS 问题在这里都会暴露出来。
docker compose exec worker python -c "
import smtplib
s = smtplib.SMTP('smtp.gmail.com', 587)
s.starttls()
s.login('your_email@gmail.com', 'your_app_password')
print('OK')
"
```

Gmail 要的是 **app password**，不是你账号密码。

### 栈重建很慢

仓库根 `make rebuild` 把所有都重建。只重建变了的那块：

```bash
cd deploy

# 只重建前端镜像 —— 适用于只改了 apps/pmet_frontend/ 下的内容。
make rebuild-frontend

# 只重建后端镜像 —— 适用于只改了 Dockerfile 或 requirements.txt。
make rebuild-backend

# 不重建，只重启 worker —— 适用于只改了 apps/pmet_backend/worker/
# 下的 Python（bind-mount 进镜像了）。
make restart-worker
```

前端镜像是慢的那个（完整 Next.js build）。后端 Python 改了不用 rebuild —— 只有 Dockerfile / requirements 改了才要。
