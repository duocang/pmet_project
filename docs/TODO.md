# TODO

只保留未完成项，已完成的见 git 历史。

## 部署

- x86_64 服务器和 GitHub Actions 上还没有跑过当前版本。

## 后端

- 管理页清空结果保留天数再保存，旧值不会被清掉：前端传 `null`，[admin.py](../apps/pmet_backend/api/routes/admin.py) 把 `null` 当作“未修改”。填 0 可以清除。
- 上传会话存在进程内存里（[upload_sessions.py](../apps/pmet_backend/api/upload_sessions.py)），API 只能跑一个进程；要用 `uvicorn --workers N`，先把会话移到 Redis。
- [results.py](../apps/pmet_backend/api/routes/results.py) 把所有匹配行读进内存再排序，百万行的结果约占 250 MB。改用 `heapq.nsmallest` 可以只保留需要的行。
- 失败任务的部分结果可能接近 1 GB，下载时没有压缩。先看线上文件的实际大小，再决定是否值得用 gzip。
- 提交页的预计时间按旧引擎估算，明显偏长：拟南芥启动子示例实际 17 秒，页面写 4–9 分钟。系数在 `apps/pmet_backend/metadata/runtime_calibration.json`。

## 流程

- 配对阶段运行时不更新进度，所以卡死任务的判定时间只能设得很长（900 秒）。配对引擎定期报告进度后可以缩短。
- 如需支持 RNA 结合蛋白 motif，需在工作流和网页暴露 `--norc` 单链扫描选项（`build_elements.py` 负链已反向互补成转录本方向，`pmet_index` / `pmet_pair` 二进制单链标记与单链位点数已支持）。
