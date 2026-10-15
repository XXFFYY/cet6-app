"""Probe both CPA endpoints using the frontend's actual headers and payload.

Run: python3 scripts/probe_cpa_translation.py --rounds 5
Results describe the observed runs; they do not guarantee future availability.
"""
import argparse
import json
from pathlib import Path
import re
import subprocess
import time
import urllib.error
import urllib.request


SAMPLES = [
    ("Education plays an important role in promoting social progress.",
     [("教育",), ("社会",), ("进步",)]),
    ("Although technology has made communication easier, it cannot replace face-to-face interaction.",
     [("技术", "科技"), ("交流", "沟通"), ("取代", "替代", "代替"), ("面对面",)]),
    ("The number of people who choose public transport has increased significantly in recent years.",
     [("公共交通", "公共运输"), ("增加", "增长", "增多", "上升"),
      ("近年", "近年来", "最近几年", "近几年", "近些年", "近些年来")]),
]
ENDPOINTS = [
    "http://127.0.0.1:8080/api/cpa/v1/chat/completions",
    "http://127.0.0.1:8317/v1/chat/completions",
]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--rounds", type=int, default=5)
    parser.add_argument("--output", type=Path, default=Path("verification/cpa-probe.json"))
    args = parser.parse_args()
    if args.rounds < 1:
        parser.error("--rounds must be positive")
    root = Path(__file__).resolve().parent.parent
    exported = subprocess.run(
        ["node", str(root / "scripts/frontend_translation_request.cjs")],
        input=json.dumps([sample[0] for sample in SAMPLES]),
        text=True, capture_output=True, check=True, cwd=root,
    )
    requests = json.loads(exported.stdout)
    assert all(request["payload"]["model"] == "gemini-3.8-flash-high" for request in requests)
    results = []
    for iteration in range(args.rounds):
        sample_index = iteration % len(SAMPLES)
        frontend = requests[sample_index]
        text, term_groups = SAMPLES[sample_index]
        for endpoint in ENDPOINTS:
            result = {"round": iteration + 1, "endpoint": endpoint,
                      "requested_model": frontend["payload"]["model"], "text_en": text}
            request = urllib.request.Request(
                endpoint,
                data=json.dumps(frontend["payload"], ensure_ascii=False).encode("utf-8"),
                headers=frontend["headers"], method="POST",
            )
            started = time.monotonic()
            try:
                with urllib.request.urlopen(request, timeout=frontend["timeout_seconds"]) as response:
                    data = json.load(response)
                    result["status"] = response.status
                content = data.get("choices", [{}])[0].get("message", {}).get("content", "").strip()
                result["response_model"] = data.get("model")
                result["translation_zh"] = content
                result["content_ok"] = bool(re.search(r"[\u4e00-\u9fff]", content)) and all(
                    any(term in content for term in terms) for terms in term_groups
                ) and "<think" not in content.lower()
                result["ok"] = result["status"] == 200 and result["content_ok"]
            except urllib.error.HTTPError as error:
                result.update(status=error.code, error=error.read().decode("utf-8", errors="replace")[:1000], ok=False)
            except Exception as error:
                result.update(error=str(error), ok=False)
            result["elapsed_seconds"] = round(time.monotonic() - started, 3)
            results.append(result)
            print(json.dumps(result, ensure_ascii=False), flush=True)
    summary = {
        "requested_model": "gemini-3.8-flash-high",
        "headers_and_payload": "exported from frontend source",
        "timeout_seconds": requests[0]["timeout_seconds"],
        "total": len(results), "passed": sum(result["ok"] for result in results),
        "results": results,
    }
    output = args.output if args.output.is_absolute() else root / args.output
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\n")
    print(f"Observed success: {summary['passed']}/{summary['total']}; report: {output}")
    return 0 if summary["passed"] == summary["total"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
