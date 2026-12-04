# Evaluation summary: smoke-v1

- Status: **complete**
- Success rate: 100.0% (resolved 1 / denominator 1; 1 run in total (questions × repeats), 0 unmeasurable, 0.0%)
- Per-repeat success rates: 100.0%; mean 100.0%, sample standard deviation —
- Per-question bootstrap 95% interval (10000 resamples, seed 0): [100.0%, 100.0%]
- Model: qwen3.6-35b-a3b; config hash: `b20c5698d622136a0f2a92a1e6f842b07fda44e6e78a2c010144dadf31a7e94e`; taskset sha256: `7462bbd305be13ca354baaf65ab65bb95c9431ca7f0a6991155413ebc4336ecd`; platform: linux-x64

| Per run (within denominator) | mean / median |
|---|---|
| token | 398707.0 / 398707.0 |
| Turns (model requests) | 29.0 / 29.0 |
| Wall time (s) | 79.4 / 79.4 |

Per-run token = input + cacheRead + output (reasoning is already included in output).

## Outcome counts

- resolved: 1

## Cost

- Actual: 0.7732 yuan (1 attempt, including retries); estimated: 0.86 yuan (assumption source: smoke-2026-11-26 measured ×2 (single sample: 194578 input + 6439 output, 18 turns))
- Basis: input+cacheRead+cacheWrite at the input price, output at the output price (reasoning is already included in output, not counted twice); no cache discount

## Unmeasurable (excluded from the denominator)

None
