# core

PMET 的两个引擎，Rust workspace，只用标准库。

| 目录 | 内容 | 产物 |
|---|---|---|
| `common/` | 两个引擎必须一致的部分：二进制 hit 文件格式、尾概率和 10 位舍入 | 库 |
| `indexing/` | motif 扫描、每启动子打分、top-N | `pmet_index` |
| `pairing/` | motif 对共现富集 | `pmet_pairing` |

行为以 [indexing-spec](../docs/methods/indexing-spec.md) 和 [pairing-spec](../docs/methods/pairing-spec.md) 为准。

```bash
make build         # 编译到 build/pmet_index、build/pmet_pairing
make test-core     # 单元测试
make test-oracle   # 对照 tests/oracle 的 golden 和错误输入
```
