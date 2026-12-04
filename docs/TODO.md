# TODO

只保留未完成项，已完成的见 git 历史。

## 部署

- 基于预构建镜像的 `make deploy` 还在 `dev` 分支上，没有移植到当前的目录结构和 Rust 引擎。
- x86_64 服务器和 GitHub Actions 上还没有跑过当前版本。

## 后端

- 管理页清空 MinHash 门槛或结果保留天数再保存，旧值不会被清掉：前端传 `null`，[admin.py](../apps/pmet_backend/api/routes/admin.py) 把 `null` 当作“未修改”。填 0 可以清除。
- 上传会话存在进程内存里（[upload_sessions.py](../apps/pmet_backend/api/upload_sessions.py)），API 只能跑一个进程；要用 `uvicorn --workers N`，先把会话移到 Redis。
- [results.py](../apps/pmet_backend/api/routes/results.py) 把所有匹配行读进内存再排序，百万行的结果约占 250 MB。改用 `heapq.nsmallest` 可以只保留需要的行。
- 失败任务的部分结果可能接近 1 GB，下载时没有压缩。先看线上文件的实际大小，再决定是否值得用 gzip。
- 提交页的预计时间按旧引擎估算，明显偏长：拟南芥启动子示例实际 17 秒，页面写 4–9 分钟。系数在 `deploy/configure/runtime_calibration.json`。
- worker 并发数在 `deploy/docker-compose.yml` 里固定为 2，没有随机器核数调整。

## 流程

- 配对阶段运行时不更新进度，所以卡死任务的判定时间只能设得很长（900 秒）。配对引擎定期报告进度后可以缩短。
- `elements.sh` 中，motif 扫描不到跨外显子接缝的位置，但打分时仍把它们算作可扫描位置，外显子多的基因因此略难入选。
