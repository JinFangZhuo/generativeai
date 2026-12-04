# Trace fixture: 2026-11-26-smoke-astropy-12907-qwen3.6-mac-b

- Role: T2-14 Mac smoke re-run (checking docker top and container networking), used for replay-script fitting.
- Source: `eval/runs/smoke-2026-11-26b` (Mac arm64, code b60f0cf, run bundle 2ef360f; old directory layout), collected by the control session on 2026-11-28; `raw.jsonl` gzip-compressed, all other files verbatim
- Instance: `astropy__astropy-12907`; result: failure_type `none`, grade `resolved`, grading architecture `arm64`
- Model: {'provider': 'qwen-api', 'id': 'qwen3.6-35b-a3b'}; engine: {'name': 'pi', 'version': '1.5.1'}
- 18 model requests, first 2026-11-26T12:51:11.582Z, last 2026-11-26T12:52:29.703Z (UTC); usage input 378,239, output 7,721 (reasoning 3,309), cacheRead 0
- Cost (at 1.8 / 10.8 yuan per million, list price, no caching): 0.7642 yuan
- config_hash `b20c5698d622136a0f2a92a1e6f842b07fda44e6e78a2c010144dadf31a7e94e`; taskset_sha256 `7462bbd305be13ca354baaf65ab65bb95c9431ca7f0a6991155413ebc4336ecd`
- Re-running the analysis: `python3 scripts/context-replay.py <attempt dir> --out <dir>`; `PYTHONPATH=eval eval/.venv/bin/python scripts/run-anatomy.py <attempt dir> --out <dir>`

## Files and sha256

| File | Bytes | sha256 | Notes |
|---|---|---|---|
| `astropy__astropy-12907/1/events.jsonl` | 169,772 | `60ba57df8dae38663c801fc60d330329792fb403278aea0b9e83372152a31a04` |  |
| `astropy__astropy-12907/1/grade/1/grade.log` | 306,651 | `50628bd13600bb0b86b348746003c80fc48ee4523917b52da5bc37f4e35de9af` |  |
| `astropy__astropy-12907/1/grade/1/report.json` | 1,845 | `a2847d31d494a34531b2adfd8617cfde91a8ddf102cd21cd14cf36201b78cd72` |  |
| `astropy__astropy-12907/1/models.json` | 420 | `9f31f1ef8fb887d07cfba3f6c85b4eb1c418932ff397f33333d8aedd1e400622` |  |
| `astropy__astropy-12907/1/patch.diff` | 504 | `0172ca0d430e58fc42e46d478f879e667a9a6e262295d7b49aea68cbc53d5986` |  |
| `astropy__astropy-12907/1/raw.jsonl.gz` | 191,160 | `316d1eda8c7fbff282844ea71ee410cc1480111882d8ae072ff9a303603f6bf4` | 12,036,689 bytes uncompressed, sha256 8343903238cbc822f6c3e5e5c48548d83a83860445af936c782f78ff4b52cceb |
| `astropy__astropy-12907/1/record.json` | 1,020 | `f85ff36a99282b5f308acd4658b5d8a0f50b1d8f698fa4cc84669593f219fc40` |  |
| `proxy.jsonl` | 5,292 | `eef85f0f9183008aea4e26eb2afb4d30899d80311898e2ba4302703604b03a42` |  |
| `summary.json` | 1,225 | `fb9ac1f7276b853b8d4b70bf8fa92c009dce1976396581551c4043d103d564e0` |  |
| `summary.md` | 1,057 | `49353b6137e0b356b6e673d0e46ee702bfcc07415adf74b34aeec2f0ed29c5c8` |  |
