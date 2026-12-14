window.labRuns = [
  {
    "id": "fix-1",
    "started": "2026-12-13T04:39:45.616Z",
    "source": "buggy-shop",
    "mode": "Scripted agent",
    "runId": "run-2",
    "status": "not_fixed",
    "approval": "readonly",
    "calls": [
      {
        "callId": "fix-ls",
        "tool": "ls",
        "path": ".",
        "result": "Policy"
      },
      {
        "callId": "fix-read-cart",
        "tool": "read",
        "path": "cart.py",
        "result": "Policy"
      },
      {
        "callId": "fix-read-pricing",
        "tool": "read",
        "path": "pricing.py",
        "result": "Policy"
      },
      {
        "callId": "fix-read-tests",
        "tool": "read",
        "path": "tests/test_pricing.py",
        "result": "Policy"
      },
      {
        "callId": "fix-write-test",
        "tool": "write",
        "path": "tests/test_coupon_bug.py",
        "result": "Approved",
        "content": "import unittest\n\nfrom cart import Cart\nfrom pricing import apply_discount\n\n\nclass CouponBugTests(unittest.TestCase):\n    \"\"\"Regression tests for the coupon overcharge bug report.\"\"\"\n\n    def test_percentage_coupon_on_250_order(self):\n        self.assertEqual(apply_discount(250.0, 10), 225.0)\n\n    def test_cart_total_with_coupon(self):\n        c = Cart()\n        c.add(\"chair\", 250.0)\n        self.assertEqual(c.total(coupon_percent=10), 243.0)\n\n\nif __name__ == \"__main__\":\n    unittest.main()\n"
      },
      {
        "callId": "fix-edit",
        "tool": "edit",
        "path": "pricing.py",
        "result": "Blocked",
        "edits": [
          {
            "oldText": "    return round(total - percent, 2)",
            "newText": "    return round(total * (100 - percent) / 100, 2)"
          }
        ]
      }
    ],
    "pending": null,
    "baseline": {
      "test_cart.CartTests.test_rejects_bad_quantity": "pass",
      "test_cart.CartTests.test_subtotal": "pass",
      "test_cart.CartTests.test_total_without_coupon": "pass",
      "test_pricing.PricingTests.test_add_tax": "pass",
      "test_pricing.PricingTests.test_no_discount_keeps_total": "pass",
      "test_pricing.PricingTests.test_rejects_invalid_percent": "pass"
    },
    "repro": {
      "test_cart.CartTests.test_rejects_bad_quantity": "pass",
      "test_cart.CartTests.test_subtotal": "pass",
      "test_cart.CartTests.test_total_without_coupon": "pass",
      "test_coupon_bug.CouponBugTests.test_cart_total_with_coupon": "fail",
      "test_coupon_bug.CouponBugTests.test_percentage_coupon_on_250_order": "fail",
      "test_pricing.PricingTests.test_add_tax": "pass",
      "test_pricing.PricingTests.test_no_discount_keeps_total": "pass",
      "test_pricing.PricingTests.test_rejects_invalid_percent": "pass"
    },
    "after": {
      "test_cart.CartTests.test_rejects_bad_quantity": "pass",
      "test_cart.CartTests.test_subtotal": "pass",
      "test_cart.CartTests.test_total_without_coupon": "pass",
      "test_coupon_bug.CouponBugTests.test_cart_total_with_coupon": "fail",
      "test_coupon_bug.CouponBugTests.test_percentage_coupon_on_250_order": "fail",
      "test_pricing.PricingTests.test_add_tax": "pass",
      "test_pricing.PricingTests.test_no_discount_keeps_total": "pass",
      "test_pricing.PricingTests.test_rejects_invalid_percent": "pass"
    },
    "checks": [
      {
        "label": "Agent added or changed a test",
        "ok": true,
        "detail": "tests/test_coupon_bug.py"
      },
      {
        "label": "New test fails on the original code",
        "ok": true,
        "detail": "test_cart_total_with_coupon: fail; test_percentage_coupon_on_250_order: fail"
      },
      {
        "label": "Code under test was changed",
        "ok": false,
        "detail": "only tests changed"
      },
      {
        "label": "New test passes on the fixed code",
        "ok": false,
        "detail": "test_cart_total_with_coupon: fail; test_percentage_coupon_on_250_order: fail"
      },
      {
        "label": "Full test suite passes",
        "ok": false,
        "detail": "exit code 1"
      },
      {
        "label": "No regressions",
        "ok": true,
        "detail": "6 previously passing test(s) still pass"
      }
    ],
    "diff": "diff --git a/tests/test_coupon_bug.py b/tests/test_coupon_bug.py\nnew file mode 100644\nindex 0000000..c35d32e\n--- /dev/null\n+++ b/tests/test_coupon_bug.py\n@@ -0,0 +1,20 @@\n+import unittest\n+\n+from cart import Cart\n+from pricing import apply_discount\n+\n+\n+class CouponBugTests(unittest.TestCase):\n+    \"\"\"Regression tests for the coupon overcharge bug report.\"\"\"\n+\n+    def test_percentage_coupon_on_250_order(self):\n+        self.assertEqual(apply_discount(250.0, 10), 225.0)\n+\n+    def test_cart_total_with_coupon(self):\n+        c = Cart()\n+        c.add(\"chair\", 250.0)\n+        self.assertEqual(c.total(coupon_percent=10), 243.0)\n+\n+\n+if __name__ == \"__main__\":\n+    unittest.main()\n",
    "message": "Not fixed after 1 round(s). Handing over to a person with the evidence below."
  },
  {
    "id": "fix-2",
    "started": "2026-12-13T04:45:15.094Z",
    "source": "buggy-shop",
    "mode": "Scripted agent",
    "runId": "run-3",
    "status": "fixed",
    "approval": "readonly",
    "calls": [
      {
        "callId": "fix-ls",
        "tool": "ls",
        "path": ".",
        "result": "Policy"
      },
      {
        "callId": "fix-read-cart",
        "tool": "read",
        "path": "cart.py",
        "result": "Policy"
      },
      {
        "callId": "fix-read-pricing",
        "tool": "read",
        "path": "pricing.py",
        "result": "Policy"
      },
      {
        "callId": "fix-read-tests",
        "tool": "read",
        "path": "tests/test_pricing.py",
        "result": "Policy"
      },
      {
        "callId": "fix-write-test",
        "tool": "write",
        "path": "tests/test_coupon_bug.py",
        "result": "Approved",
        "content": "import unittest\n\nfrom cart import Cart\nfrom pricing import apply_discount\n\n\nclass CouponBugTests(unittest.TestCase):\n    \"\"\"Regression tests for the coupon overcharge bug report.\"\"\"\n\n    def test_percentage_coupon_on_250_order(self):\n        self.assertEqual(apply_discount(250.0, 10), 225.0)\n\n    def test_cart_total_with_coupon(self):\n        c = Cart()\n        c.add(\"chair\", 250.0)\n        self.assertEqual(c.total(coupon_percent=10), 243.0)\n\n\nif __name__ == \"__main__\":\n    unittest.main()\n"
      },
      {
        "callId": "fix-edit",
        "tool": "edit",
        "path": "pricing.py",
        "result": "Approved",
        "edits": [
          {
            "oldText": "    return round(total - percent, 2)",
            "newText": "    return round(total * (100 - percent) / 100, 2)"
          }
        ]
      }
    ],
    "pending": null,
    "baseline": {
      "test_cart.CartTests.test_rejects_bad_quantity": "pass",
      "test_cart.CartTests.test_subtotal": "pass",
      "test_cart.CartTests.test_total_without_coupon": "pass",
      "test_pricing.PricingTests.test_add_tax": "pass",
      "test_pricing.PricingTests.test_no_discount_keeps_total": "pass",
      "test_pricing.PricingTests.test_rejects_invalid_percent": "pass"
    },
    "repro": {
      "test_cart.CartTests.test_rejects_bad_quantity": "pass",
      "test_cart.CartTests.test_subtotal": "pass",
      "test_cart.CartTests.test_total_without_coupon": "pass",
      "test_coupon_bug.CouponBugTests.test_cart_total_with_coupon": "fail",
      "test_coupon_bug.CouponBugTests.test_percentage_coupon_on_250_order": "fail",
      "test_pricing.PricingTests.test_add_tax": "pass",
      "test_pricing.PricingTests.test_no_discount_keeps_total": "pass",
      "test_pricing.PricingTests.test_rejects_invalid_percent": "pass"
    },
    "after": {
      "test_cart.CartTests.test_rejects_bad_quantity": "pass",
      "test_cart.CartTests.test_subtotal": "pass",
      "test_cart.CartTests.test_total_without_coupon": "pass",
      "test_coupon_bug.CouponBugTests.test_cart_total_with_coupon": "pass",
      "test_coupon_bug.CouponBugTests.test_percentage_coupon_on_250_order": "pass",
      "test_pricing.PricingTests.test_add_tax": "pass",
      "test_pricing.PricingTests.test_no_discount_keeps_total": "pass",
      "test_pricing.PricingTests.test_rejects_invalid_percent": "pass"
    },
    "checks": [
      {
        "label": "Agent added or changed a test",
        "ok": true,
        "detail": "tests/test_coupon_bug.py"
      },
      {
        "label": "New test fails on the original code",
        "ok": true,
        "detail": "test_cart_total_with_coupon: fail; test_percentage_coupon_on_250_order: fail"
      },
      {
        "label": "Code under test was changed",
        "ok": true,
        "detail": "pricing.py"
      },
      {
        "label": "New test passes on the fixed code",
        "ok": true,
        "detail": "test_cart_total_with_coupon: pass; test_percentage_coupon_on_250_order: pass"
      },
      {
        "label": "Full test suite passes",
        "ok": true,
        "detail": "exit code 0"
      },
      {
        "label": "No regressions",
        "ok": true,
        "detail": "6 previously passing test(s) still pass"
      }
    ],
    "diff": "diff --git a/pricing.py b/pricing.py\nindex bf94530..1c38c7d 100644\n--- a/pricing.py\n+++ b/pricing.py\n@@ -7,7 +7,7 @@ def apply_discount(total, percent):\n     \"\"\"Return the total after a percentage discount (0-100).\"\"\"\n     if not 0 <= percent <= 100:\n         raise ValueError(\"percent must be between 0 and 100\")\n-    return round(total - percent, 2)\n+    return round(total * (100 - percent) / 100, 2)\n \n \n def add_tax(amount, rate=TAX_RATE):\ndiff --git a/tests/test_coupon_bug.py b/tests/test_coupon_bug.py\nnew file mode 100644\nindex 0000000..c35d32e\n--- /dev/null\n+++ b/tests/test_coupon_bug.py\n@@ -0,0 +1,20 @@\n+import unittest\n+\n+from cart import Cart\n+from pricing import apply_discount\n+\n+\n+class CouponBugTests(unittest.TestCase):\n+    \"\"\"Regression tests for the coupon overcharge bug report.\"\"\"\n+\n+    def test_percentage_coupon_on_250_order(self):\n+        self.assertEqual(apply_discount(250.0, 10), 225.0)\n+\n+    def test_cart_total_with_coupon(self):\n+        c = Cart()\n+        c.add(\"chair\", 250.0)\n+        self.assertEqual(c.total(coupon_percent=10), 243.0)\n+\n+\n+if __name__ == \"__main__\":\n+    unittest.main()\n",
    "message": "Fixed in the first round"
  }
];
