# Evaluation summary: smoke-v1

- Status: **complete**
- Success rate: 100.0% (resolved 1 / denominator 1; 1 instance in total, 0 unmeasurable, 0.0%)
- Model: qwen3.6-35b-a3b; config hash: `b20c5698d622136a0f2a92a1e6f842b07fda44e6e78a2c010144dadf31a7e94e`; taskset sha256: `7462bbd305be13ca354baaf65ab65bb95c9431ca7f0a6991155413ebc4336ecd`; platform: linux-arm64

| Per run (within denominator) | mean / median |
|---|---|
| token | 385960.0 / 385960.0 |
| Turns (model requests) | 18.0 / 18.0 |
| Wall time (s) | 82.8 / 82.8 |

Per-run token = input + cacheRead + output (reasoning is already included in output).

## Outcome counts

- resolved: 1

## Cost

- Actual: 0.7642 yuan (1 attempt, including retries); estimated: 0.86 yuan (assumption source: smoke-2026-11-26 measured ×2 (single sample: 194578 input + 6439 output, 18 turns))
- Basis: input+cacheRead+cacheWrite at the input price, output at the output price (reasoning is already included in output, not counted twice); no cache discount

## Unmeasurable (excluded from the denominator)

None
