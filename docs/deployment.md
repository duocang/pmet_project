# Deployment

**[English](#en) · [中文](#cn)**

<a id="en"></a>

| | Command | What it does |
| --- | --- | --- |
| On a server | `make deploy` | pulls the images CI built for the current commit and restarts |
| On your own machine | `make up` | builds the images here and mounts the source, for development |

Both run the same six services, described in `deploy/compose.yml`; `make up` adds `deploy/compose.dev.yml`. Only nginx is reachable from outside, on port 5960, over plain HTTP: put a TLS proxy in front of a public server, and let it add the client to `X-Forwarded-For` (nginx: `$proxy_add_x_forwarded_for`), which the login and session limits count by.

## First installation on a server

Needs Docker with Compose v2.

```bash
git clone https://github.com/duocang/pmet_project.git && cd pmet_project
./pmet fetch                             # reference and pre-computed indexes, about 16 GB
cp deploy/.env.example deploy/.env && chmod 600 deploy/.env  # then fill it in: address of the site, emails, ...
make admin-token                         # optional: enables /admin
docker login ghcr.io -u <github-user>    # a GitHub token with read:packages
make deploy
```

For result emails, see [email-setup.md](email-setup.md).

### From an older version

Settings used to be files in `deploy/configure/`. The first `make deploy` copies them to the new places, passwords included, and leaves the old folder alone. The old site runs from the checkout, so stop it before `git pull`, and only once the new images can be downloaded; if one is `MISSING`, wait for CI on `main` first:

```bash
git rev-parse HEAD                                    # note it, to be able to go back
docker login ghcr.io -u <github-user>
git fetch && for i in backend frontend nginx; do docker pull ghcr.io/duocang/pmet-$i:$(git rev-parse origin/main) || echo MISSING; done
make down                                             # when no task is running
cp -a deploy/configure deploy/configure.bak
git checkout -- deploy/configure && git pull --ff-only
make deploy
```

`make down && git checkout <old-commit> && cp -a deploy/configure.bak/. deploy/configure/ && make up` goes back. When all is well, delete both old folders: they contain passwords.

## Updating

```bash
make deploy                              # latest main
PMET_TAG=<full-commit-sha> make deploy   # this version, e.g. to roll back
```

It refuses to restart while a task runs (`FORCE=1` overrides). A commit has images only if its CI run on `main` succeeded. `docker image prune -a --filter "until=720h"` removes old images.

## Day to day

In `deploy/`, on either kind of machine:

```bash
docker compose ps
docker compose logs -f worker
docker compose restart worker && docker compose restart liveness-watchdog
docker compose exec worker bash
```

Never run `make up` or `make rebuild` on a server: they replace the published images with local builds.

| To change | Do this |
| --- | --- |
| site address, emails, tasks at a time, threads per task | `deploy/.env` ([all settings](../deploy/.env.example)), then `make up`, or `make deploy` on a server (`PMET_TAG=<current sha> make deploy` keeps the version) |
| nginx | edit `deploy/nginx/nginx.conf`; on a server, commit it and run `make deploy` once CI is done |

Back up `results/app/` (tasks and results), `deploy/state/` (admin token, settings, logs) and `deploy/.env` (contains passwords).

## When something is wrong

| Symptom | Look at |
| --- | --- |
| site does not answer | `curl -s localhost:5960/health`, then `docker compose ps` |
| tasks stay in the queue | `docker compose logs --tail=50 worker`; often out of memory, so lower `PMET_WORKERS` |
| task stopped after 15 minutes without progress or CPU use | `docker compose logs liveness-watchdog` |
| upload fails with 413 | `client_max_body_size` in `deploy/nginx/nginx.conf` |
| no emails | `docker compose logs worker`, and [email-setup.md](email-setup.md) |

---

<a id="cn"></a>

# 部署

| | 命令 | 作用 |
| --- | --- | --- |
| 服务器 | `make deploy` | 拉取 CI 为当前提交构建的镜像并重启 |
| 自己的电脑 | `make up` | 在本机构建镜像并挂载源码，用于开发 |

两者运行同样的六个服务，定义在 `deploy/compose.yml`；`make up` 会再加上 `deploy/compose.dev.yml`。对外只开放 nginx 的 5960 端口，走 HTTP；公网服务器请在前面放一个 TLS 代理，并让它把客户端地址加进 `X-Forwarded-For`（nginx 用 `$proxy_add_x_forwarded_for`），登录和会话限制按这个地址计数。

## 服务器首次安装

需要 Docker 和 Compose v2。

```bash
git clone https://github.com/duocang/pmet_project.git && cd pmet_project
./pmet fetch                             # 参考基因组和预计算索引，约 16 GB
cp deploy/.env.example deploy/.env && chmod 600 deploy/.env  # 然后填写：网站地址、邮件等
make admin-token                         # 可选：启用 /admin
docker login ghcr.io -u <github-user>    # 带 read:packages 权限的 GitHub token
make deploy
```

结果邮件的设置见 [email-setup.md](email-setup.md)。

### 从旧版本升级

以前的设置是 `deploy/configure/` 里的一组文件。第一次 `make deploy` 会把它们（包括密码）复制到新位置，旧目录保持不动。旧网站直接运行仓库里的代码，所以要先停掉再 `git pull`；停之前先确认新镜像能下载，出现 `MISSING` 就等 `main` 的 CI 完成：

```bash
git rev-parse HEAD                                    # 记下来，以便退回
docker login ghcr.io -u <github-user>
git fetch && for i in backend frontend nginx; do docker pull ghcr.io/duocang/pmet-$i:$(git rev-parse origin/main) || echo MISSING; done
make down                                             # 确认没有任务在运行
cp -a deploy/configure deploy/configure.bak
git checkout -- deploy/configure && git pull --ff-only
make deploy
```

需要退回时运行 `make down && git checkout <旧提交> && cp -a deploy/configure.bak/. deploy/configure/ && make up`。确认一切正常后，删掉这两个旧目录：里面有密码。

## 更新

```bash
make deploy                              # main 的最新版本
PMET_TAG=<完整 commit SHA> make deploy   # 指定版本，例如回滚
```

有任务在运行时会拒绝重启（`FORCE=1` 可覆盖）。只有在 `main` 上 CI 成功的提交才有镜像。`docker image prune -a --filter "until=720h"` 可清理旧镜像。

## 日常操作

在 `deploy/` 目录下，两种机器都适用：

```bash
docker compose ps
docker compose logs -f worker
docker compose restart worker && docker compose restart liveness-watchdog
docker compose exec worker bash
```

不要在服务器上运行 `make up` 或 `make rebuild`：它们会把发布的镜像换成本机构建的版本。

| 要改什么 | 怎么改 |
| --- | --- |
| 网站地址、邮件、同时运行的任务数、每个任务的线程数 | 改 `deploy/.env`（[全部设置](../deploy/.env.example)），再运行 `make up`，服务器上用 `make deploy`（`PMET_TAG=<当前 sha> make deploy` 不升级版本） |
| nginx | 改 `deploy/nginx/nginx.conf`；服务器上要先提交，等 CI 完成后运行 `make deploy` |

需要备份 `results/app/`（任务和结果）、`deploy/state/`（管理员 token、设置、日志）和 `deploy/.env`（含密码）。

## 出问题时

| 现象 | 看哪里 |
| --- | --- |
| 网站没有响应 | `curl -s localhost:5960/health`，再看 `docker compose ps` |
| 任务一直排队 | `docker compose logs --tail=50 worker`；常见原因是内存不足，可调低 `PMET_WORKERS` |
| 任务 15 分钟没有进度、也不占 CPU，被终止 | `docker compose logs liveness-watchdog` |
| 上传报 413 | `deploy/nginx/nginx.conf` 里的 `client_max_body_size` |
| 收不到邮件 | `docker compose logs worker`，以及 [email-setup.md](email-setup.md) |
