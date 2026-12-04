# 前后端接口约定

后端 Pydantic 模型是唯一事实来源，其余由工具推导和校验。

```text
apps/pmet_backend/api/models/*.py
  → make api-types
  → apps/pmet_frontend/lib/api/openapi.json
  → apps/pmet_frontend/lib/api/schema.d.ts
  → lib/api/{tasks,results,files,indexing,admin}.ts
  → 页面
```

## 改一个接口

1. 改后端模型和路由。每个 JSON 接口都要声明 `response_model`；没有声明的字段会被静默丢弃。
2. 运行 `make api-types`，把生成的两个文件一起提交。
3. 运行 `cd apps/pmet_frontend && npx tsc --noEmit`，按报错改调用处。
4. 如果返回内容是有意改变的，运行 `PMET_UPDATE_BASELINE=1 /tmp/pmet_test_venv/bin/python tests/backend/test_api_contract.py` 更新基线，并检查基线的 diff。

CI 运行 `make api-types-check`，生成文件与代码不一致时失败。生成结果依赖 FastAPI 和 Pydantic 版本，请用 `apps/pmet_backend/requirements.lock` 安装依赖。

## 约定

- 页面只从 `@/lib/api` 调用后端，只从 `@/lib/types` 取类型；这两处不手写任何接口字段。文件上传是唯一不走类型化客户端的调用，因为 `fetch` 不提供上传进度。
- 非 2xx 响应统一为 `{"detail": "给用户看的字符串"}`，参数校验错误另带 `errors: [{field, message}]`。前端统一抛出 `ApiError(status, message)`。
- 人工编辑或历史遗留的磁盘数据（索引元数据、基因组元数据、审计日志、任务 JSON 里的耗时估计）在读取处先校验：丢弃、跳过或重新计算无效部分，不让 `response_model` 把接口变成 500。
- 默认只允许同源访问。`next dev` 跑在 `:3000` 时，前端设 `NEXT_PUBLIC_API_URL=http://localhost:8000`，后端设 `PMET_CORS_ORIGINS=http://localhost:3000`。
- 管理员会话在设置了 `REDIS_URL` 时存 Redis，否则存进程内存；会话与 admin token 绑定，换 token 即失效。

## 依赖

直接依赖写在 `requirements.txt`，更新锁文件：

```bash
uv pip compile apps/pmet_backend/requirements.txt --universal --python-version 3.11 -o apps/pmet_backend/requirements.lock
```
