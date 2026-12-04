# Deployment

**[English](#en) · [中文](#cn)**

<a id="en"></a>

| | Command | What it does |
| --- | --- | --- |
| On a server | `make deploy` | pulls the images CI built for the current commit and restarts |
| On your own machine | `make up` | builds the images here and mounts the source, for development |

Both run the same six services, described in `deploy/compose.yml`; `make up` adds `deploy/compose.dev.yml`. Only nginx is reachable from outside, on port 5960, over plain HTTP: put a TLS proxy in front of a public server.

## First installation on a server

Needs Docker with Compose v2.

```bash
git clone https://github.com/duocang/pmet_project.git && cd pmet_project
./pmet fetch                             # reference and pre-computed indexes, about 16 GB
make admin-token                         # optional: enables /admin
docker login ghcr.io -u <github-user>    # a GitHub token with read:packages
make deploy
```

For result emails, see [email-setup.md](email-setup.md).

A server that still runs an older checkout needs `git pull --ff-only` before its first `make deploy`. Note the old commit and copy `deploy/configure/` first; `git checkout <old-commit> && make up` goes back.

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
docker compose restart worker
docker compose exec worker bash
```

Never run `make up` or `make rebuild` on a server: they replace the published images with local builds.

| To change | Do this |
| --- | --- |
| tasks at a time | `PMET_WORKERS=4` in `deploy/.env`, then `make deploy` or `make up` |
| threads per task | `deploy/configure/cpu_configuration.txt`, then restart the api and the worker |
| nginx | edit `deploy/nginx/nginx.conf`; on a server, commit it and run `make deploy` once CI is done |

Back up `results/app/` (tasks and results) and `deploy/configure/` (contains passwords).

## When something is wrong

| Symptom | Look at |
| --- | --- |
| site does not answer | `curl -s localhost:5960/health`, then `docker compose ps` |
| tasks stay in the queue | `docker compose logs --tail=50 worker`; often out of memory, so lower `PMET_WORKERS` |
| task stopped after 15 minutes without progress | `docker compose logs liveness-watchdog` |
| upload fails with 413 | `client_max_body_size` in `deploy/nginx/nginx.conf` |
| no emails | `docker compose logs worker`, and [email-setup.md](email-setup.md) |

---

<a id="cn"></a>

# 部署

| | 命令 | 作用 |
| --- | --- | --- |
| 服务器 | `make deploy` | 拉取 CI 为当前提交构建的镜像并重启 |
| 自己的电脑 | `make up` | 在本机构建镜像并挂载源码，用于开发 |

两者运行同样的六个服务，定义在 `deploy/compose.yml`；`make up` 会再加上 `deploy/compose.dev.yml`。对外只开放 nginx 的 5960 端口，走 HTTP；公网服务器请在前面放一个 TLS 代理。

## 服务器首次安装

需要 Docker 和 Compose v2。

```bash
git clone https://github.com/duocang/pmet_project.git && cd pmet_project
./pmet fetch                             # 参考基因组和预计算索引，约 16 GB
make admin-token                         # 可选：启用 /admin
docker login ghcr.io -u <github-user>    # 带 read:packages 权限的 GitHub token
make deploy
```

结果邮件的设置见 [email-setup.md](email-setup.md)。

仍在运行旧版本的服务器，首次 `make deploy` 之前要先 `git pull --ff-only`。先记下旧提交号，并备份 `deploy/configure/`；需要退回时运行 `git checkout <旧提交> && make up`。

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
docker compose restart worker
docker compose exec worker bash
```

不要在服务器上运行 `make up` 或 `make rebuild`：它们会把发布的镜像换成本机构建的版本。

| 要改什么 | 怎么改 |
| --- | --- |
| 同时运行的任务数 | 在 `deploy/.env` 写 `PMET_WORKERS=4`，再运行 `make deploy` 或 `make up` |
| 每个任务的线程数 | 改 `deploy/configure/cpu_configuration.txt`，再重启 api 和 worker |
| nginx | 改 `deploy/nginx/nginx.conf`；服务器上要先提交，等 CI 完成后运行 `make deploy` |

需要备份 `results/app/`（任务和结果）和 `deploy/configure/`（含密码）。

## 出问题时

| 现象 | 看哪里 |
| --- | --- |
| 网站没有响应 | `curl -s localhost:5960/health`，再看 `docker compose ps` |
| 任务一直排队 | `docker compose logs --tail=50 worker`；常见原因是内存不足，可调低 `PMET_WORKERS` |
| 任务 15 分钟没有进度后被终止 | `docker compose logs liveness-watchdog` |
| 上传报 413 | `deploy/nginx/nginx.conf` 里的 `client_max_body_size` |
| 收不到邮件 | `docker compose logs worker`，以及 [email-setup.md](email-setup.md) |
